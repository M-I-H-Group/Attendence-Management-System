import { useEffect, useState } from 'react';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { getSocket } from '../../services/socket';

function statusVariant(status) {
  if (status?.connected) return 'green';
  if (['connecting', 'reconnecting'].includes(status?.state)) return 'yellow';
  return 'gray';
}

function privateRelayVariant(status) {
  if (status?.state === 'running') return 'green';
  if (['starting', 'stopping'].includes(status?.state)) return 'yellow';
  if (status?.state === 'error') return 'red';
  return 'gray';
}

function privateRelayLabel(status) {
  if (status?.state === 'running') return 'Ready';
  if (status?.state === 'starting') return 'Starting';
  if (status?.state === 'stopping') return 'Stopping';
  if (status?.state === 'error') return 'Needs attention';
  return 'Stopped';
}

function shortId(value) {
  const text = String(value || '');
  if (text.length <= 24) return text || 'Not initialized';
  return `${text.slice(0, 12)}…${text.slice(-8)}`;
}

export default function RemoteAccessSettings() {
  const desktop = typeof window !== 'undefined' && !!window.amsDesktop?.isDesktop;
  const [loading, setLoading] = useState(desktop);
  const [saving, setSaving] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [claimBusy, setClaimBusy] = useState(false);
  const [revokingClient, setRevokingClient] = useState('');
  const [privateRelayBusy, setPrivateRelayBusy] = useState('');
  const [relayUrl, setRelayUrl] = useState('');
  const [gatewayEnabled, setGatewayEnabled] = useState(false);
  const [privateRelayEnabled, setPrivateRelayEnabled] = useState(false);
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
      setRelayUrl(result?.config?.relay_url || '');
      setGatewayEnabled(result?.config?.gateway_enabled === true);
      setPrivateRelayEnabled(result?.config?.private_relay_enabled === true);
      setGateway(result?.gateway || null);
      setRemote(result?.remote || null);
      setPrivateRelay(relayInspection?.status || result?.privateRelay || null);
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

    socket.on('gateway:status', onGateway);
    socket.on('gateway:pairing', onPairing);
    socket.on('remote-gateway:status', onRemote);
    socket.on('remote-gateway:list', onGateways);
    socket.on('private-relay:status', onPrivateRelay);

    return () => {
      socket.off('gateway:status', onGateway);
      socket.off('gateway:pairing', onPairing);
      socket.off('remote-gateway:status', onRemote);
      socket.off('remote-gateway:list', onGateways);
      socket.off('private-relay:status', onPrivateRelay);
    };
  }, [desktop]);

  if (!desktop) return null;

  const privateRelayLocked = privateRelayEnabled || ['starting', 'running', 'stopping'].includes(privateRelay?.state);

  async function saveConfig() {
    setSaving(true);
    setMessage(null);
    try {
      const result = await window.amsDesktop.updateGatewayConfig({
        gateway_enabled: gatewayEnabled,
        relay_url: relayUrl.trim(),
        private_relay_enabled: false,
      });
      if (!result?.ok) throw new Error(result?.error || 'Unable to update Remote Access settings.');
      setGateway(result.gateway || null);
      setRemote(result.remote || null);
      setRelayUrl(result.config?.relay_url || '');
      setGatewayEnabled(result.config?.gateway_enabled === true);
      setMessage({ type: 'success', text: 'Remote Access settings updated.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to update Remote Access settings.' });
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
      if (!result?.ok) throw new Error(result?.error || 'Unable to start the private relay.');
      setPrivateRelayEnabled(true);
      setRelayUrl(result.config?.relay_url || '');
      setGatewayEnabled(result.config?.gateway_enabled === true);
      setGateway(result.gateway || null);
      setRemote(result.remote || null);
      setMessage({ type: 'success', text: 'Private relay is ready. Copy the remote address to the other PC.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to start the private relay.' });
    } finally {
      setPrivateRelayBusy('');
    }
  }

  async function stopPrivateRelay() {
    if (!window.confirm('Stop private remote access from this office PC?')) return;
    setPrivateRelayBusy('stop');
    setMessage(null);
    try {
      const result = await window.amsDesktop.stopPrivateRelay();
      setPrivateRelay(result?.status || null);
      if (result?.config) {
        setPrivateRelayEnabled(result.config.private_relay_enabled === true);
        setRelayUrl(result.config.relay_url || '');
        setGatewayEnabled(result.config.gateway_enabled === true);
        setGateway(result.gateway || null);
        setRemote(result.remote || null);
      }
      if (!result?.ok) throw new Error(result?.error || 'Unable to stop the private relay.');
      setPrivateRelayEnabled(false);
      setRelayUrl(result.config?.relay_url || '');
      setGatewayEnabled(result.config?.gateway_enabled === true);
      setGateway(result.gateway || null);
      setRemote(result.remote || null);
      setMessage({ type: 'success', text: 'Private relay stopped.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to stop the private relay.' });
    } finally {
      setPrivateRelayBusy('');
    }
  }

  async function copyRemoteAddress() {
    try {
      await navigator.clipboard.writeText(privateRelay?.remote_url || '');
      setMessage({ type: 'success', text: 'Remote relay address copied.' });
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
      setMessage({ type: 'success', text: 'Pairing code created. Enter it on the remote Desktop.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to create a pairing code.' });
    } finally {
      setPairingBusy(false);
    }
  }

  async function revokeClient(clientId) {
    if (!window.confirm('Revoke this remote Desktop from the office Gateway?')) return;
    setRevokingClient(clientId);
    setMessage(null);
    try {
      const result = await window.amsDesktop.revokeGatewayClient(clientId);
      if (!result?.ok) throw new Error(result?.error || 'Unable to revoke remote access.');
      await loadStatus();
      setMessage({ type: 'success', text: 'Remote Desktop access revoked.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to revoke remote access.' });
    } finally {
      setRevokingClient('');
    }
  }

  async function claimPairingCode() {
    setClaimBusy(true);
    setMessage(null);
    try {
      const result = await window.amsDesktop.pairRemoteGateway(claimCode.trim());
      if (!result?.ok) throw new Error(result?.error || 'Unable to pair this Desktop.');
      setClaimCode('');
      await loadStatus();
      setMessage({ type: 'success', text: 'Office Gateway paired with this Desktop.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to pair this Desktop.' });
    } finally {
      setClaimBusy(false);
    }
  }

  const pairedGateways = remote?.gateways || [];
  const authorizedClients = gateway?.authorized_clients || [];

  return (
    <Card
      title="Remote Access"
      subtitle="Securely reach office biometric devices through an outbound relay. The AMS database remains local on each computer."
    >
      {loading ? (
        <p className="text-sm text-slate-500">Loading Remote Access status…</p>
      ) : (
        <div className="space-y-5">
          {message && (
            <div className={`rounded-xl border px-4 py-3 text-sm ${
              message.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}>
              {message.text}
            </div>
          )}

          <section className="rounded-xl border border-blue-200 bg-blue-50/60 p-4" aria-labelledby="private-relay-title">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 id="private-relay-title" className="text-sm font-semibold text-slate-900">Private relay for testing</h3>
                  <Badge variant={privateRelayVariant(privateRelay)} dot={privateRelay?.state === 'running'}>
                    {privateRelayLabel(privateRelay)}
                  </Badge>
                </div>
                <p className="mt-1 text-xs leading-5 text-slate-600">
                  AMS starts the relay and secure Tailscale address automatically. Tailscale must be installed and signed in on both PCs.
                </p>
                {privateRelay?.state === 'error' && (
                  <p className="mt-2 text-sm font-medium text-red-700" role="alert">{privateRelay.error}</p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap gap-2">
                {!privateRelayLocked && (
                  <Button onClick={startPrivateRelay} loading={privateRelayBusy === 'start'}>
                    Start private relay
                  </Button>
                )}
                {(privateRelayEnabled || privateRelay?.state === 'running') && (
                  <Button
                    variant="secondary"
                    onClick={stopPrivateRelay}
                    loading={privateRelayBusy === 'stop'}
                    disabled={privateRelayBusy === 'start'}
                  >
                    Stop
                  </Button>
                )}
                {privateRelay?.tailscale?.installed === false && (
                  <Button variant="secondary" onClick={openTailscaleDownload}>Install Tailscale</Button>
                )}
              </div>
            </div>

            {privateRelay?.remote_url && (
              <div className="mt-4 rounded-lg border border-blue-200 bg-white p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Address for the remote PC</p>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 break-all rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-800">
                    {privateRelay.remote_url}
                  </code>
                  <Button size="sm" variant="secondary" onClick={copyRemoteAddress}>Copy address</Button>
                </div>
              </div>
            )}
          </section>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_220px]">
            <Input
              label="Relay URL"
              hint={privateRelayLocked
                ? 'Managed automatically by the private relay.'
                : 'Enter the copied wss:// address on a remote PC, or use a hosted relay address.'}
              value={relayUrl}
              placeholder="wss://relay.example.com/device"
              onChange={(event) => setRelayUrl(event.target.value)}
              disabled={privateRelayLocked}
            />

            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Office Gateway</p>
                  <p className="mt-1 text-xs text-slate-500">Share this PC's locally reachable biometric devices.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Enable Office Gateway"
                  aria-checked={gatewayEnabled}
                  onClick={() => setGatewayEnabled((value) => !value)}
                  disabled={privateRelayLocked}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    gatewayEnabled ? 'bg-blue-600' : 'bg-slate-300'
                  } ${
                    privateRelayLocked ? 'cursor-not-allowed opacity-60' : ''
                  }`}
                >
                  <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                    gatewayEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={saveConfig} loading={saving} disabled={privateRelayLocked}>Apply Remote Access</Button>
            <Badge variant={statusVariant(gateway)} dot={gateway?.connected}>
              Office Gateway: {gateway?.state || (gatewayEnabled ? 'not connected' : 'disabled')}
            </Badge>
            <Badge variant={statusVariant(remote)} dot={remote?.connected}>
              Remote client: {remote?.state || 'disabled'}
            </Badge>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Share this office PC</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Gateway ID: <span className="font-mono">{shortId(gateway?.gateway_id)}</span>
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={createPairingCode}
                  loading={pairingBusy}
                  disabled={!gateway?.connected}
                >
                  Create pairing code
                </Button>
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
            </div>

            <div className="rounded-xl border border-slate-200 p-4">
              <p className="text-sm font-semibold text-slate-900">Pair this Desktop to an office Gateway</p>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                Enter the 8-digit code shown on the office PC. Pairing authorizes only the biometric command allowlist.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  className="input font-mono tracking-wider"
                  inputMode="numeric"
                  maxLength={8}
                  placeholder="12345678"
                  value={claimCode}
                  onChange={(event) => setClaimCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
                />
                <Button
                  variant="secondary"
                  onClick={claimPairingCode}
                  loading={claimBusy}
                  disabled={claimCode.length !== 8 || !remote?.connected}
                >
                  Pair Gateway
                </Button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-sm font-semibold text-slate-900">Authorized remote Desktops</p>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              These installations can use the biometric-device command allowlist through this office Gateway.
            </p>
            {authorizedClients.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No remote Desktop is currently authorized for this Gateway.</p>
            ) : (
              <div className="mt-3 space-y-2">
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
                      disabled={!!revokingClient || !gateway?.connected}
                      onClick={() => revokeClient(client.clientId)}
                    >
                      Revoke
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-sm font-semibold text-slate-900">Paired office Gateways</p>
            {pairedGateways.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No office Gateway has been paired with this Desktop yet.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {pairedGateways.map((item) => (
                  <div key={item.gatewayId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <span className="font-mono text-xs text-slate-600">{shortId(item.gatewayId)}</span>
                    <Badge variant={item.online ? 'green' : 'gray'} dot={item.online}>
                      {item.online ? 'Online' : 'Offline'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="text-xs leading-5 text-slate-500">
            Remote Access never opens K40 port 4370 to the internet and does not upload this AMS database.
            The office Desktop makes an outbound relay connection and executes only approved biometric-device commands.
          </p>
        </div>
      )}
    </Card>
  );
}
