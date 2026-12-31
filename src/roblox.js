const transferUrl = 'https://apis.roblox.com/transfer/v1/robux-transfer';
const historyPageLimit = 10;
const bareTransferId = (id) => typeof id === 'string' || Number.isSafeInteger(id)
  ? String(id).replace(/^RXT-/i, '')
  : '';

function hasFailureReason(body) {
  const code = body?.failureReason;
  return code != null && code !== 0 && code !== '0' && code !== '';
}

function readDiagnostics(body, secrets, challenge) {
  const rawCode = body?.failureReason;
  const code = typeof rawCode === 'string' && /^-?\d{1,16}$/.test(rawCode) ? Number(rawCode) : rawCode;
  const failureReason = Number.isSafeInteger(code) && code !== 0 ? code : null;
  let message = typeof body?.errorMessage === 'string' ? body.errorMessage.trim() : '';
  if (!message && Array.isArray(body?.errors) && typeof body.errors[0]?.message === 'string') {
    message = body.errors[0].message;
  }
  if (challenge) message = '';
  for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) {
    message = message.replaceAll(secret, '[redacted]');
  }
  const errorMessage = message
    .replace(/\b(?:ROBLOSECURITY|x-csrf-token|rblx-challenge-(?:id|metadata)|cookie|authorization)["']?\s*[:=]\s*(?:Bearer\s+)?(?:"[^"]*"|'[^']*'|[^\s;,]+)/gi, '[redacted]')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}<>]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 200)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd() || null;
  return { failureReason, errorMessage };
}

function transferError(response, status, reason) {
  return { status, reason, ...response.diagnostics };
}

export function createRobloxClient({ cookie, senderId, fetchImpl = fetch }) {
  let csrf;

  async function request(url, { body, authenticated = false, signal = AbortSignal.timeout(8000) } = {}) {
    const headers = { accept: 'application/json' };
    if (authenticated) headers.cookie = '.ROBLOSECURITY=' + cookie;
    if (body) headers['content-type'] = 'application/json';
    if (body && authenticated && csrf) headers['x-csrf-token'] = csrf;
    const options = {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal
    };
    const response = await fetchImpl(url, options);
    const token = response.headers.get('x-csrf-token');
    const result = await readResponse(response, headers['x-csrf-token']);
    if (authenticated && body && result.status === 403 && token && /^[\x21-\x7e]{1,4096}$/.test(token) &&
        token !== headers['x-csrf-token'] && !requiresAction(result) && !hasFailureReason(result.json)) {
      csrf = token;
      const retried = await fetchImpl(url, {
        ...options,
        headers: { ...headers, 'x-csrf-token': token }
      });
      return readResponse(retried, token);
    }
    return result;
  }

  async function readResponse(response, sentToken) {
    const challenge = response.headers.has('rblx-challenge-id') || response.headers.has('rblx-challenge-type');
    const json = await response.json().catch(() => null);
    return {
      status: response.status,
      ok: response.ok,
      challenge,
      json,
      diagnostics: readDiagnostics(json, [cookie, sentToken, response.headers.get('x-csrf-token')], challenge)
    };
  }

  function requiresAction(result) {
    if (result.challenge) return 'verification_required';
    if (result.json?.ampRecourseActions?.includes?.('ParentConsentRecourse')) return 'parental_approval';
    if (result.json?.ampRecourseActions?.length) return 'roblox_action_required';
    return null;
  }

  async function checkSender() {
    const sender = await request('https://users.roblox.com/v1/users/authenticated', { authenticated: true });
    const senderAction = requiresAction(sender);
    if (senderAction) return { status: 'action_required', reason: senderAction };
    if (sender.status === 401 || sender.status === 403 || (sender.ok && sender.json?.id !== senderId)) {
      return { status: 'failed', reason: 'sender_session_mismatch' };
    }
    if (!sender.ok) return { status: 'failed', reason: 'sender_check_failed' };
    return { status: 'session_valid', id: senderId, username: sender.json.name ?? null };
  }

  async function resolveRecipient(username) {
    const lookup = await request('https://users.roblox.com/v1/usernames/users', {
      body: { usernames: [username], excludeBannedUsers: true }
    });
    if (!lookup.ok || !Array.isArray(lookup.json?.data)) throw new Error('lookup_failed');
    const recipient = lookup.json.data.find((user) =>
      typeof user?.name === 'string' && user.name.toLowerCase() === username.toLowerCase());
    if (!Number.isSafeInteger(recipient?.id) || recipient.id <= 0) return null;
    return { id: recipient.id, username: recipient.name, display_name: recipient.displayName ?? null };
  }

  async function findOutgoingTransfer(transferId) {
    const target = bareTransferId(transferId);
    if (!target) return 'inconclusive';

    const url = new URL(`https://apis.roblox.com/transaction-records/v1/users/${senderId}/transactions`);
    url.search = new URLSearchParams({
      limit: '100', transactionType: 'CurrencyTransfer', itemPricingType: 'PaidAndLimited'
    });
    const signal = AbortSignal.timeout(8000);
    const cursors = new Set();
    for (let page = 0; page < historyPageLimit; page++) {
      const response = await request(url.href, { authenticated: true, signal });
      if (!response.ok || requiresAction(response) || !Array.isArray(response.json?.data)) {
        throw new Error('history_unavailable');
      }
      const found = response.json.data.some((row) => {
        const details = row?.details;
        const rawAmount = row?.currency?.amount;
        const amount = typeof rawAmount === 'string' ? Number(rawAmount) : rawAmount;
        return bareTransferId(details?.transferRequestId) === target &&
          String(details?.senderTargetId ?? details?.senderUserId) === String(senderId) &&
          Number.isSafeInteger(amount) && amount < 0;
      });
      if (found) return 'outgoing_found';

      const cursor = response.json.nextPageCursor;
      if (cursor == null || cursor === '') return 'not_found';
      if (typeof cursor !== 'string' || cursors.has(cursor)) break;
      cursors.add(cursor);
      url.searchParams.set('cursor', cursor);
    }
    return 'inconclusive';
  }

  async function send({ username, robux }, recordTransferId) {
    const sender = await checkSender();
    if (sender.status !== 'session_valid') return sender;
    const recipient = await resolveRecipient(username).catch(() => undefined);
    if (recipient === undefined) return { status: 'failed', reason: 'lookup_failed' };
    if (!recipient) return { status: 'failed', reason: 'recipient_not_found' };
    if (recipient.id === senderId) return { status: 'failed', reason: 'recipient_is_sender' };

    const initiated = await request(transferUrl + '/initiate-transfer', {
      body: { transferOrigin: 1, recipientId: recipient.id },
      authenticated: true
    });
    const initiationAction = requiresAction(initiated);
    if (initiationAction) return transferError(initiated, 'action_required', initiationAction);
    const transferId = initiated.json?.transferRequestId;
    if (!initiated.ok || typeof transferId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(transferId)) {
      return transferError(initiated, 'failed', 'initiate_refused');
    }

    recordTransferId(transferId);
    const processed = await request(transferUrl + '/process-transfer/' + encodeURIComponent(transferId), {
      body: { robuxAmount: robux },
      authenticated: true
    });
    const processAction = requiresAction(processed);
    if (processAction) return transferError(processed, 'action_required', processAction);
    const invalidSuccessBody = processed.ok && (!processed.json ||
      typeof processed.json !== 'object' || Array.isArray(processed.json));
    if (processed.status === 408 || processed.status >= 500 || invalidSuccessBody) {
      return transferError(processed, 'unknown', 'process_unconfirmed');
    }
    if (!processed.ok || hasFailureReason(processed.json)) {
      return transferError(processed, 'failed', 'process_refused');
    }
    const message = processed.json.errorMessage;
    if ((typeof message === 'string' && message.trim()) ||
        (Array.isArray(processed.json.errors) && processed.json.errors.length > 0)) {
      return transferError(processed, 'unknown', 'process_unconfirmed');
    }
    return { status: 'sent', reason: null };
  }

  return { checkSender, resolveRecipient, findOutgoingTransfer, send };
}
