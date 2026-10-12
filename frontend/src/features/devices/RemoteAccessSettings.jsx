import { useEffect, useState } from 'react';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { getSocket } from '../../services/socket';

function privateRelayVariant(status, gatewayReady) {
  if (status?.state === 'running' && gatewayReady) return 'green';
  if (['starting', 'running', 'stopping'].includes(status?.state)) return 'yellow';
  if (status?.state === 'error') return 'red';
  return 'gray';
}

function privateRelayLabel(status, gatewayReady) {
  if (status?.state === 'running') return gatewayReady ? 'Ready' : 'Connecting';
  if (status?.state === 'starting') return 'Starting';
  if (status?.state === 'stopping') return 'Stopping';
  if (status?.state === 'error') return 'Needs attention';
  return 'Off';
}

function shortId(value) {
  const text = String(value || '');
  if (text.length <= 24) return text || 'Not initialized';
  return `${text.slice(0, 12)}…${text.slice(-8)}`;
}

function SetupChoice({ selected, title, description, onClick }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`min-h-24 rounded-xl border p-4 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${
        selected
          ? 'border-blue-500 bg-blue-50 text-blue-950'
          : 'border-slate-200 bg-white text-slate-900 hover:border-blue-300 hover:bg-blue-50/40'
      }`}
    >
      <span className="block text-sm font-semibold">{title}</span>
      <span className={`mt-1 block text-xs leading-5 ${selected ? 'text-blue-700' : 'text-slate-500'}`}>
        {description}
      </span>
    </button>
  );
}

export default function RemoteAccessSettings() {
  const desktop = typeof window !== 'undefined' && !!window.amsDesktop?.isDesktop;
  const [loading, setLoading] = useState(desktop);
  const [saving, setSaving] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [claimBusy, setClaimBusy] = useState(false);
  const [revokingClient, setRevokingClient] = useState('');
  const [privateRelayBusy, setPrivateRelayBusy] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudUrl, setCloudUrl] = useState('');
  const [cloudRelay, setCloudRelay] = useState(null);
  const [cloudEnabled, setCloudEnabled] = useState(false);
  const [setupMode, setSetupMode] = useState(null);
  const [relayUrl, setRelayUrl] = useState('');
  const [gateway, setGateway] = useState(null);
  const [remote, setRemote] = useState(null);
  const [privateRelay, setPrivateRelay] = useState(null);
  const [pairing, setPairing] = useState(null);
  const [claimCode, setClaimCode] = useState('');
  const [message, setMessage] = useState(null);

  async function loadStatus() {
    if (!desktop) return;
    try {
      const [result, relayInspection] = await Promise.all([
        window.amsDesktop.gatewayStatus(),
        window.amsDesktop.privateRelayStatus(),
      ]);
      const config = result?.config || {};
      setRelayUrl(config.cloud_relay_enabled ? '' : (config.relay_url || ''));
      setCloudUrl(config.cloud_relay_url || '');
      setCloudEnabled(config.cloud_relay_enabled === true);
      setCloudRelay(result?.cloudRelay || null);
      setGateway(result?.gateway || null);
      setRemote(result?.remote || null);
      setPrivateRelay(relayInspection?.status || result?.privateRelay || null);
      setSetupMode((current) => {
        if (current) return current;
        if (config.private_relay_enabled === true || config.gateway_enabled === true) return 'office';
        if (config.relay_url) return 'remote';
        return null;
      });
      if (result?.gateway?.pairing) setPairing(result.gateway.pairing);
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to load Remote Access status.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!desktop) return undefined;
    loadStatus();

    const socket = getSocket();
    if (!socket) return undefined;

    const onGateway = (status) => {
      setGateway(status || null);
      if (status?.pairing) setPairing(status.pairing);
    };
    const onPairing = (value) => setPairing(value || null);
    const onRemote = (status) => setRemote(status || null);
    const onGateways = (gateways) => {
      setRemote((previous) => ({ ...previous, gateways: gateways || [] }));
    };
    const onPrivateRelay = (status) => setPrivateRelay(status || null);
    const onCloudRelay = (status) => setCloudRelay(status || null);

    socket.on('gateway:status', onGateway);
    socket.on('gateway:pairing', onPairing);
    socket.on('remote-gateway:status', onRemote);
    socket.on('remote-gateway:list', onGateways);
    socket.on('private-relay:status', onPrivateRelay);
    socket.on('cloud-relay:status', onCloudRelay);

    return () => {
      socket.off('gateway:status', onGateway);
      socket.off('gateway:pairing', onPairing);
      socket.off('remote-gateway:status', onRemote);
      socket.off('remote-gateway:list', onGateways);
      socket.off('private-relay:status', onPrivateRelay);
      socket.off('cloud-relay:status', onCloudRelay);
    };
  }, [desktop]);

  if (!desktop) return null;

  const relayRunning = privateRelay?.state === 'running' || cloudRelay?.running === true;
  const gatewayReady = gateway?.connected === true;
  const remoteConnected = remote?.connected === true;
  const remoteConnecting = ['connecting', 'reconnecting'].includes(remote?.state);
  const tailscaleInstalled = privateRelay?.tailscale?.installed === true;
  const tailscaleConnected = privateRelay?.tailscale?.connected === true;
  const pairedGateways = remote?.gateways || [];
  const authorizedClients = gateway?.authorized_clients || [];

  function chooseMode(mode) {
    if (mode === 'remote' && relayRunning) {
      setMessage({ type: 'error', text: 'Turn off sharing on this office PC before switching to remote-PC setup.' });
      return;
    }
    setSetupMode(mode);
    setMessage(null);
  }

  async function refreshStatus() {
    setPrivateRelayBusy('check');
    setMessage(null);
    await loadStatus();
    setPrivateRelayBusy('');
  }

  async function connectToOffice() {
    if (!relayUrl.trim()) {
      setMessage({ type: 'error', text: 'Paste the connection address from the office PC first.' });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const result = await window.amsDesktop.updateGatewayConfig({
        gateway_enabled: false,
        relay_url: relayUrl.trim(),
        private_relay_enabled: false,
        cloud_relay_enabled: false,
      });
      if (result?.config) setRelayUrl(result.config.relay_url || '');
      if (result?.gateway) setGateway(result.gateway);
      if (result?.remote) setRemote(result.remote);
      if (!result?.ok) throw new Error(result?.error || 'Unable to connect to the office PC.');
      setMessage({ type: 'success', text: 'Connected to the office PC. Enter the pairing code to finish setup.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to connect to the office PC.' });
    } finally {
      setSaving(false);
    }
  }

  async function changeOfficeConnection() {
    setSaving(true);
    setMessage(null);
    try {
      const result = await window.amsDesktop.updateGatewayConfig({
        gateway_enabled: false,
        relay_url: '',
        private_relay_enabled: false,
        cloud_relay_enabled: false,
      });
      if (!result?.ok) throw new Error(result?.error || 'Unable to change the office connection.');
      setGateway(result.gateway || null);
      setRemote(result.remote || null);
      setRelayUrl('');
      setClaimCode('');
      setMessage({ type: 'success', text: 'The previous connection was cleared. Paste the new office address.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to change the office connection.' });
    } finally {
      setSaving(false);
    }
  }

  async function startPrivateRelay() {
    setPrivateRelayBusy('start');
    setMessage(null);
    try {
      const result = await window.amsDesktop.startPrivateRelay();
      setPrivateRelay(result?.status || null);
      if (!result?.ok) throw new Error(result?.error || 'Unable to start sharing.');
      setRelayUrl(result.config?.relay_url || '');
      setGateway(result.gateway || null);
      setRemote(result.remote || null);
      setMessage({ type: 'success', text: 'This office PC is ready. Create a pairing code for the remote PC.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to start sharing.' });
    } finally {
      setPrivateRelayBusy('');
    }
  }

  async function stopPrivateRelay() {
    if (!window.confirm('Turn off remote access from this office PC?')) return;
    setPrivateRelayBusy('stop');
    setMessage(null);
    try {
      const result = await window.amsDesktop.stopPrivateRelay();
      setPrivateRelay(result?.status || null);
      if (result?.config) {
        setRelayUrl(result.config.relay_url || '');
        setGateway(result.gateway || null);
        setRemote(result.remote || null);
      }
      if (!result?.ok) throw new Error(result?.error || 'Unable to turn off remote access.');
      setPairing(null);
      setMessage({ type: 'success', text: 'Remote access is off.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to turn off remote access.' });
    } finally {
      setPrivateRelayBusy('');
    }
  }

  async function startCloudRelay() {
    setCloudBusy(true);
    setMessage(null);
    try {
      const result = await window.amsDesktop.cloudRelayStart(cloudUrl.trim());
      if (!result?.ok) throw new Error(result?.error || 'Could not start cloud relay.');
      setCloudEnabled(true);
      setCloudRelay(result.status || null);
      setCloudUrl(result.remote_url || cloudUrl);
      await loadStatus();
      setMessage({ type: 'success', text: 'Local relay started. Confirm your separately configured tunnel points to localhost:8787 before connecting remotely.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Could not start cloud relay.' });
    } finally { setCloudBusy(false); }
  }

  async function stopCloudRelay() {
    if (!window.confirm('Turn off cloud sharing on this computer?')) return;
    setCloudBusy(true);
    try {
      const result = await window.amsDesktop.cloudRelayStop();
      if (!result?.ok) throw new Error(result?.error || 'Could not stop cloud relay.');
      setCloudEnabled(false);
      setCloudRelay(result.status || null);
      setPairing(null);
      await loadStatus();
      setMessage({ type: 'success', text: 'Cloud sharing stopped.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Could not stop cloud relay.' });
    } finally { setCloudBusy(false); }
  }

  async function copyRemoteAddress() {
    try {
      await navigator.clipboard.writeText(cloudEnabled ? cloudUrl : (privateRelay?.remote_url || ''));
      setMessage({ type: 'success', text: 'Connection address copied.' });
    } catch {
      setMessage({ type: 'error', text: 'Unable to copy automatically. Select and copy the address below.' });
    }
  }

  async function openTailscaleDownload() {
    const result = await window.amsDesktop.openTailscaleDownload();
    if (!result?.ok) {
      setMessage({ type: 'error', text: result?.error || 'Unable to open the Tailscale download page.' });
    }
  }

  async function createPairingCode() {
    setPairingBusy(true);
    setMessage(null);
    try {
      const result = await window.amsDesktop.createGatewayPairingCode();
      if (!result?.ok) throw new Error(result?.error || 'Unable to create a pairing code.');
      setPairing(result.pairing || null);
      setMessage({ type: 'success', text: 'Pairing code created. Give it to the person using the remote PC.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to create a pairing code.' });
    } finally {
      setPairingBusy(false);
    }
  }

  async function revokeClient(clientId) {
    if (!window.confirm('Remove access for this remote PC?')) return;
    setRevokingClient(clientId);
    setMessage(null);
    try {
      const result = await window.amsDesktop.revokeGatewayClient(clientId);
      if (!result?.ok) throw new Error(result?.error || 'Unable to remove this remote PC.');
      await loadStatus();
      setMessage({ type: 'success', text: 'Remote PC access removed.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to remove this remote PC.' });
    } finally {
      setRevokingClient('');
    }
  }

  async function claimPairingCode() {
    if (claimCode.length !== 8) {
      setMessage({ type: 'error', text: 'Enter the complete 8-digit pairing code from the office PC.' });
      return;
    }
    if (!remoteConnected) {
      setMessage({ type: 'error', text: 'Connect to the office PC before entering the pairing code.' });
      return;
    }

    setClaimBusy(true);
    setMessage(null);
    try {
      const result = await window.amsDesktop.pairRemoteGateway(claimCode.trim());
      if (!result?.ok) throw new Error(result?.error || 'Unable to pair with the office PC.');
      setClaimCode('');
      await loadStatus();
      setMessage({ type: 'success', text: 'Connected. This PC can now use the office biometric devices.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to pair with the office PC.' });
    } finally {
      setClaimBusy(false);
    }
  }

  function renderTailscaleStep() {
    if (!tailscaleInstalled) {
      return (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-950">Install Tailscale first</p>
          <p className="mt-1 text-xs leading-5 text-amber-800">Install it once on this PC, sign in, then come back here.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={openTailscaleDownload}>Install Tailscale</Button>
            <Button variant="secondary" onClick={refreshStatus} loading={privateRelayBusy === 'check'}>Check again</Button>
          </div>
        </div>
      );
    }

    if (!tailscaleConnected) {
      return (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-950">Sign in to Tailscale</p>
          <p className="mt-1 text-xs leading-5 text-amber-800">Open Tailscale from the Windows tray and sign in on this PC.</p>
          <Button className="mt-3" onClick={refreshStatus} loading={privateRelayBusy === 'check'}>I have signed in</Button>
        </div>
      );
    }

    return null;
  }

  return (
    <Card
      title="Remote Access"
      subtitle="Use the office biometric devices securely from another computer."
    >
      {loading ? (
        <p className="text-sm text-slate-500">Checking remote access…</p>
      ) : (
        <div className="space-y-5">
          {message && (
            <div
              role={message.type === 'error' ? 'alert' : 'status'}
              className={`rounded-xl border px-4 py-3 text-sm ${
                message.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
            >
              {message.text}
            </div>
          )}

          <div>
            <p className="mb-2 text-sm font-semibold text-slate-900">What should this PC do?</p>
            <div className="grid gap-3 md:grid-cols-2" role="group" aria-label="Choose this computer's remote access role">
              <SetupChoice
                selected={setupMode === 'office'}
                title="Share this office PC"
                description="Choose this where the biometric devices are connected."
                onClick={() => chooseMode('office')}
              />
              <SetupChoice
                selected={setupMode === 'remote'}
                title="Connect to the office PC"
                description="Choose this on the other computer that needs device access."
                onClick={() => chooseMode('remote')}
              />
            </div>
          </div>

          {!setupMode && (
            <div className="rounded-xl bg-slate-50 px-4 py-5 text-center text-sm text-slate-600">
              Choose one option above. AMS will show only the steps needed for this PC.
            </div>
          )}

          {setupMode === 'office' && (
            <section className="space-y-4" aria-labelledby="office-setup-title">
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 id="office-setup-title" className="text-sm font-semibold text-slate-900">Office sharing</h3>
                    <Badge variant={privateRelayVariant(cloudEnabled ? cloudRelay : privateRelay, gatewayReady)} dot={relayRunning && gatewayReady}>
                      {privateRelayLabel(cloudEnabled ? cloudRelay : privateRelay, gatewayReady)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    {relayRunning
                      ? (cloudEnabled ? 'Keep AMS and your separately configured Cloudflare Tunnel running.' : 'Keep AMS and Tailscale running on this PC while the other person is using the devices.')
                      : 'Turn this on once, then give the connection details to the remote user.'}
                  </p>
                </div>
                {relayRunning && (
                  <Button variant="secondary" onClick={cloudEnabled ? stopCloudRelay : stopPrivateRelay} loading={privateRelayBusy === 'stop' || cloudBusy}>
                    Turn off sharing
                  </Button>
                )}
              </div>

              {!relayRunning && (
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <p className="text-sm font-semibold text-slate-900">Cloud sharing (experimental)</p>
                  <p className="text-xs leading-5 text-slate-600">Requires an existing named Cloudflare Tunnel with a stable WSS hostname forwarding to http://127.0.0.1:8787. AMS does not install or manage that tunnel. Public access is disabled until security hardening is complete.</p>
                  <Input label="Secure sharing address" value={cloudUrl} placeholder="wss://devices.example.com" onChange={(event) => setCloudUrl(event.target.value)} />
                  <Button variant="secondary" loading={cloudBusy} onClick={startCloudRelay}>Start experimental cloud relay</Button>
                </div>
              )}
              {!relayRunning && <p className="text-xs font-semibold text-slate-600">Alternative: private sharing with Tailscale</p>}
              {!relayRunning && renderTailscaleStep()}

              {!relayRunning && tailscaleInstalled && tailscaleConnected && (
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
                  <p className="text-sm font-semibold text-blue-950">Ready to share</p>
                  <p className="mt-1 text-xs leading-5 text-blue-800">AMS will prepare the secure connection automatically.</p>
                  {privateRelay?.state === 'error' && privateRelay.error && (
                    <p className="mt-2 text-sm font-medium text-red-700" role="alert">{privateRelay.error}</p>
                  )}
                  <Button className="mt-3" onClick={startPrivateRelay} loading={privateRelayBusy === 'start'}>
                    {privateRelay?.state === 'error' ? 'Try again' : 'Start sharing'}
                  </Button>
                </div>
              )}

              {relayRunning && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4">
                  <p className="text-sm font-semibold text-slate-900">1. Send this connection address to the remote user</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2.5 text-xs text-slate-800 ring-1 ring-blue-200">
                      {(cloudEnabled ? cloudUrl : privateRelay?.remote_url) || 'Preparing secure address…'}
                    </code>
                    {(cloudEnabled ? cloudUrl : privateRelay?.remote_url) && <Button variant="secondary" onClick={copyRemoteAddress}>Copy address</Button>}
                  </div>
                </div>
              )}

              {relayRunning && (
                <div className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">2. Create a pairing code</p>
                      <p className="mt-1 text-xs leading-5 text-slate-500">The remote user enters this one-time code after connecting.</p>
                    </div>
                    {gatewayReady ? (
                      <Button onClick={createPairingCode} loading={pairingBusy}>Create pairing code</Button>
                    ) : (
                      <Badge variant="yellow" dot>Finishing secure connection</Badge>
                    )}
                  </div>

                  {pairing?.code && (
                    <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Pairing code</p>
                      <p className="mt-1 font-mono text-2xl font-bold tracking-[0.2em] text-blue-950">{pairing.code}</p>
                      <p className="mt-1 text-xs text-blue-700">
                        Expires {pairing.expires_at ? new Date(pairing.expires_at).toLocaleString() : 'soon'}.
                      </p>
                    </div>
                  )}

                  {authorizedClients.length === 0 ? (
                    <p className="mt-4 text-xs text-slate-500">No remote PCs have been paired yet.</p>
                  ) : (
                    <div className="mt-4 space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Paired remote PCs</p>
                      {authorizedClients.map((client) => (
                        <div key={client.clientId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-mono text-xs text-slate-600">{shortId(client.clientId)}</span>
                            <Badge variant={client.online ? 'green' : 'gray'} dot={client.online}>
                              {client.online ? 'Online' : 'Offline'}
                            </Badge>
                          </div>
                          <Button
                            size="xs"
                            variant="danger"
                            loading={revokingClient === client.clientId}
                            disabled={!!revokingClient}
                            onClick={() => revokeClient(client.clientId)}
                          >
                            Remove access
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {setupMode === 'remote' && (
            <section className="space-y-4" aria-labelledby="remote-setup-title">
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 id="remote-setup-title" className="text-sm font-semibold text-slate-900">Connect this remote PC</h3>
                    {remoteConnected && <Badge variant="green" dot>Connected</Badge>}
                    {!remoteConnected && remoteConnecting && <Badge variant="yellow" dot>Connecting</Badge>}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Use the address and pairing code shown on the office PC.</p>
                </div>
                {remoteConnected && (
                  <Button variant="secondary" onClick={changeOfficeConnection} loading={saving}>Change connection</Button>
                )}
              </div>


              {!remoteConnected && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4">
                  <Input
                    label="1. Paste the connection address"
                    hint="Copy it from the Remote Access screen on the office PC."
                    value={relayUrl}
                    placeholder="wss://devices.example.com"
                    onChange={(event) => setRelayUrl(event.target.value)}
                  />
                  {remote?.last_error && <p className="mt-2 text-sm text-red-700" role="alert">{remote.last_error}</p>}
                  <Button className="mt-3" onClick={connectToOffice} loading={saving}>
                    {remoteConnecting ? 'Reconnect' : 'Connect to office PC'}
                  </Button>
                </div>
              )}

              {remoteConnected && (
                <div className="rounded-xl border border-slate-200 p-4">
                  <p className="text-sm font-semibold text-slate-900">2. Enter the 8-digit pairing code</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Ask the person at the office PC to create this code.</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input
                      aria-label="8-digit pairing code"
                      className="input font-mono tracking-wider"
                      inputMode="numeric"
                      maxLength={8}
                      placeholder="12345678"
                      value={claimCode}
                      onChange={(event) => setClaimCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
                    />
                    <Button onClick={claimPairingCode} loading={claimBusy}>Pair office PC</Button>
                  </div>

                  {pairedGateways.length > 0 && (
                    <div className="mt-4 space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Available office PCs</p>
                      {pairedGateways.map((item) => (
                        <div key={item.gatewayId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                          <span className="font-mono text-xs text-slate-600">{shortId(item.gatewayId)}</span>
                          <Badge variant={item.online ? 'green' : 'gray'} dot={item.online}>
                            {item.online ? 'Ready' : 'Offline'}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {setupMode && (
            <p className="border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">
              Only biometric-device commands are shared. The AMS database stays on this PC.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
