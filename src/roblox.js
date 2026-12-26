const transferUrl = 'https://apis.roblox.com/transfer/v1/robux-transfer';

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
    let response = await fetchImpl(url, options);
    const token = response.headers.get('x-csrf-token');
    if (authenticated && body && response.status === 403 && token && token !== csrf &&
        !response.headers.has('rblx-challenge-id') && !response.headers.has('rblx-challenge-type')) {
      await response.body?.cancel();
      csrf = token;
      response = await fetchImpl(url, {
        ...options,
        headers: { ...headers, 'x-csrf-token': csrf }
      });
    }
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

  async function send({ username, robux }, recordTransferId) {
    const sender = await request('https://users.roblox.com/v1/users/authenticated', { authenticated: true });
    const senderAction = requiresAction(sender);
    if (senderAction) return { status: 'action_required', reason: senderAction };
    if (!sender.ok || sender.json?.id !== senderId) return { status: 'failed', reason: 'sender_session_mismatch' };

    const lookup = await request('https://users.roblox.com/v1/usernames/users', {
      body: { usernames: [username], excludeBannedUsers: true }
    });
    if (!lookup.ok || !Array.isArray(lookup.json?.data)) return { status: 'failed', reason: 'lookup_failed' };
    const recipient = lookup.json.data.find((user) => user?.name?.toLowerCase() === username.toLowerCase());
    if (!Number.isSafeInteger(recipient?.id) || recipient.id <= 0) return { status: 'failed', reason: 'recipient_not_found' };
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
    const failure = processed.json?.failureReason;
    if (!processed.ok || (failure != null && failure !== 0 && failure !== '0' && failure !== '')) {
      return { status: 'failed', reason: 'process_refused' };
    }
    return { status: 'sent', reason: null };
  }

  return { send };
}
