const form = document.querySelector('#transfer-form');
const keyInput = form.elements.key;
const lookup = document.querySelector('#lookup');
const httpStatus = document.querySelector('#http-status');
const outcome = document.querySelector('#outcome');
const json = document.querySelector('#json-response');
const transfers = new Map();
let keyNumber = 1;

const scenarios = {
  sent: { status: 'sent', reason: null },
  verification: { status: 'action_required', reason: 'verification_required' },
  approval: { status: 'action_required', reason: 'parental_approval' },
  unknown: { status: 'unknown', reason: 'process_unconfirmed' },
  refused: { status: 'failed', reason: 'process_refused' }
};
const resultMessages = {
  sent: 'Roblox accepted the simulated transfer.',
  action_required: 'Check Roblox for the requested verification or approval.',
  unknown: 'Check the transaction history before attempting another transfer.',
  failed: 'Roblox refused the simulated transfer.'
};

function show(label, message, data, state = '') {
  httpStatus.textContent = label;
  httpStatus.dataset.state = state;
  outcome.textContent = message;
  json.textContent = JSON.stringify(data, null, 2);
}

function resultState(status) {
  if (status === 'failed') return 'error';
  return status === 'sent' ? '' : 'attention';
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const fields = new FormData(form);
  const id = fields.get('key');
  const username = fields.get('username').toLowerCase();
  const robux = Number(fields.get('robux'));
  const saved = transfers.get(id);
  if (saved) {
    if (saved.username !== username || saved.robux !== robux) {
      show('HTTP 409 · Conflict', 'This key already belongs to a different transfer.', { error: 'idempotency_conflict' }, 'error');
      return;
    }
    show('HTTP 200 · Saved record', 'The first result was returned. No additional transfer was submitted.', saved, resultState(saved.status));
    return;
  }
  const result = {
    id, username, robux, ...scenarios[fields.get('scenario')],
    transfer_id: 'RXT-demo-' + (transfers.size + 1),
    created_at: new Date().toISOString()
  };
  transfers.set(id, result);
  lookup.disabled = false;
  show('HTTP 201 · Created', resultMessages[result.status], result, resultState(result.status));
});

document.querySelector('#new-key').addEventListener('click', () => {
  do {
    keyNumber += 1;
    keyInput.value = 'example-transfer-' + String(keyNumber).padStart(2, '0');
  } while (transfers.has(keyInput.value));
  keyInput.focus();
});

lookup.addEventListener('click', () => {
  if (!keyInput.reportValidity()) return;
  const saved = transfers.get(keyInput.value);
  if (saved) show('HTTP 200 · Saved record', resultMessages[saved.status], saved, resultState(saved.status));
  else show('HTTP 404 · Not found', 'Run a simulation with this key first.', { error: 'not_found' }, 'error');
});
