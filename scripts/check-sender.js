const apiKey = process.env.API_KEY;
const port = Number(process.env.PORT ?? 8788);
if (!apiKey || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Set API_KEY and PORT using .env.example.');
  process.exit(1);
}
try {
  const response = await fetch('http://127.0.0.1:' + port + '/v1/sender', {
    headers: { authorization: 'Bearer ' + apiKey },
    signal: AbortSignal.timeout(10000)
  });
  const sender = await response.json();
  console.log(JSON.stringify(sender, null, 2));
  if (!response.ok || sender.status !== 'session_valid') process.exitCode = 1;
} catch {
  console.error('Sender check failed. Check that the local gateway is running.');
  process.exitCode = 1;
}
