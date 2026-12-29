const transferUrl = 'https://apis.roblox.com/transfer/v1/robux-transfer';

function hasFailureReason(body) {
  const code = body?.failureReason;
  return code != null && code !== 0 && code !== '0' && code !== '';
}

export function createRobloxClient({ cookie, senderId, fetchImpl = fetch }) {
  let csrf;

  async function request(url, { body, authenticated = false } = {}) {
    const headers = { accept: 'application/json' };
    if (authenticated) headers.cookie = '.ROBLOSECURITY=' + cookie;
    if (body) headers['content-type'] = 'application/json';
    if (body && authenticated && csrf) headers['x-csrf-token'] = csrf;
    const options = {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    };
    const response = await fetchImpl(url, options);
    const token = response.headers.get('x-csrf-token');
    const result = await readResponse(response);
    if (authenticated && body && result.status === 403 && token &&
        token !== headers['x-csrf-token'] && !requiresAction(result) && !hasFailureReason(result.json)) {
      csrf = token;
      const retried = await fetchImpl(url, {
        ...options,
        headers: { ...headers, 'x-csrf-token': token }
      });
      return readResponse(retried);
    }
    return result;
  }

  async function readResponse(response) {
    return {
      status: response.status,
      ok: response.ok,
      challenge: response.headers.has('rblx-challenge-id') || response.headers.has('rblx-challenge-type'),
      json: await response.json().catch(() => null)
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
    if (initiationAction) return { status: 'action_required', reason: initiationAction };
    const transferId = initiated.json?.transferRequestId;
    if (!initiated.ok || typeof transferId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(transferId)) {
      return { status: 'failed', reason: 'initiate_refused' };
    }

    recordTransferId(transferId);
    const processed = await request(transferUrl + '/process-transfer/' + encodeURIComponent(transferId), {
      body: { robuxAmount: robux },
      authenticated: true
    });
    const processAction = requiresAction(processed);
    if (processAction) return { status: 'action_required', reason: processAction };
    const invalidSuccessBody = processed.ok && (!processed.json ||
      typeof processed.json !== 'object' || Array.isArray(processed.json));
    if (processed.status === 408 || processed.status >= 500 || invalidSuccessBody) {
      return { status: 'unknown', reason: 'process_unconfirmed' };
    }
    if (!processed.ok || hasFailureReason(processed.json)) {
      return { status: 'failed', reason: 'process_refused' };
    }
    const message = processed.json.errorMessage;
    if ((typeof message === 'string' && message.trim()) ||
        (Array.isArray(processed.json.errors) && processed.json.errors.length > 0)) {
      return { status: 'unknown', reason: 'process_unconfirmed' };
    }
    return { status: 'sent', reason: null };
  }

  return { checkSender, resolveRecipient, send };
}
