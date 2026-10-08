import { useEffect, useState } from 'react';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { useToast } from '../../context/ToastContext';

function StatusDot({ online }) {
  return <span className={`h-2.5 w-2.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-slate-300'}`} />;
}

export default function RemoteAccessSettings() {
  const toast = useToast();
  const desktop = typeof window !== 'undefined' ? window.amsDesktop : null;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [relayUrl, setRelayUrl] = useState('');
  const [gatewayEnabled, setGatewayEnabled] = useState(false);
  const [status, setStatus] = useState(null);
  const [pairingCode, setPairingCode] = useState(null);
  const [claimCode, setClaimCode] = useState('');
  const [error, setError] = useState('');

  async function refresh() {
    if (!desktop?.gatewayStatus) return;
    try {
      const result = await desktop.gatewayStatus();
      setRelayUrl(result?.config?.relay_url || '');
      setGatewayEnabled(result?.config?.gateway_enabled === true);
      setStatus(result || null);
      if (result?.gateway?.pairing?.code) setPairingCode(result.gateway.pairing);
    } catch (err) {
      setError(err.message || 'Unable to load Remote Access settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!desktop?.gatewayStatus) {
      setLoading(false);
      return undefined;
    }
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, []);

  if (!desktop?.gatewayStatus) return null;

  async function save() {
    setSaving(true);
    setError('');
    try {
      const result = await desktop.updateGatewayConfig({
        relay_url: relayUrl.trim(),
        gateway_enabled: gatewayEnabled,
      });
      if (!result?.ok) throw new Error(result?.error || 'Unable to save Remote Access settings.');
      setStatus(result);
      toast.success('Remote Access settings saved.');
    } catch (err) {
      setError(err.message || 'Unable to save Remote Access settings.');
    } finally {
      setSaving(false);
    }
  }

  async function generatePairingCode() {
    setPairing(true);
    setError('');
    try {
      const result = await desktop.createGatewayPairingCode();
      if (!result?.ok) throw new Error(result?.error || 'Unable to create pairing code.');
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      await refresh();
      toast.success('Pairing code created.');
    } catch (err) {
      setError(err.message || 'Unable to create pairing code.');
    } finally {
      setPairing(false);
    }
  }

  async function claimGateway() {
    const code = claimCode.trim();
    if (!/^\d{8}$/.test(code)) {
      setError('Enter the 8-digit pairing code shown on the office Desktop.');
      return;
    }

    setClaiming(true);
    setError('');
    try {
      const result = await desktop.pairRemoteGateway(code);
      if (!result?.ok) throw new Error(result?.error || 'Unable to pair gateway.');
      setClaimCode('');
      toast.success('Pairing request sent. The gateway list will refresh automatically.');
      window.setTimeout(refresh, 750);
    } catch (err) {
      setError(err.message || 'Unable to pair gateway.');
    } finally {
      setClaiming(false);
    }
  }

  const gateway = status?.gateway || {};
  const remote = status?.remote || {};
  const pairedGateways = remote?.gateways || [];
  const relayConnected = remote?.connected || gateway?.connected;

  return (
    <Card
      title="Remote biometric access"
      subtitle="Securely share this PC's locally reachable biometric device, or pair this Desktop with another office gateway. AMS attendance data remains local."
    >
      <div className="space-y-5">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <Input
            label="Relay URL"
            hint="Use wss:// for internet access. Plain ws:// is accepted only for localhost development."
            value={relayUrl}
            disabled={loading}
            placeholder="wss://relay.example.com"
            onChange={(event) => setRelayUrl(event.target.value)}
          />
          <Button onClick={save} loading={saving} disabled={loading}>
            Save remote access
          </Button>
        </div>

        <div className="rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <StatusDot online={gateway?.connected} />
                <p className="text-sm font-semibold text-slate-900">Office Gateway</p>
              </div>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                When enabled, this Desktop opens an outbound encrypted connection to the relay. No K40 or AMS server port is exposed publicly.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={gatewayEnabled}
              onClick={() => setGatewayEnabled((value) => !value)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${gatewayEnabled ? 'bg-blue-600' : 'bg-slate-300'}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${gatewayEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg bg-slate-50 px-3 py-2.5">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Gateway ID</p>
              <p className="mt-1 break-all font-mono text-xs text-slate-700">{gateway?.gateway_id || 'Not initialized'}</p>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2.5">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Relay status</p>
              <p className="mt-1 text-xs font-semibold text-slate-700">
                {relayConnected ? 'Connected' : gatewayEnabled || relayUrl ? (gateway?.state || remote?.state || 'Offline') : 'Not configured'}
              </p>
            </div>
          </div>

          <div className="mt-4">
            <Button
              variant="secondary"
              size="sm"
              loading={pairing}
              disabled={!gateway?.connected}
              onClick={generatePairingCode}
            >
              Generate pairing code
            </Button>
            {pairingCode?.code && (
              <div className="mt-3 inline-flex flex-col rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-blue-600">Pairing code</span>
                <span className="mt-1 font-mono text-2xl font-bold tracking-[0.2em] text-blue-950">{pairingCode.code}</span>
                <span className="mt-1 text-[11px] text-blue-700">
                  Expires {pairingCode.expires_at ? new Date(pairingCode.expires_at).toLocaleTimeString() : 'soon'}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 p-4">
          <div className="flex items-center gap-2">
            <StatusDot online={remote?.connected} />
            <p className="text-sm font-semibold text-slate-900">Remote client</p>
          </div>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Enter an 8-digit code from another office Desktop to authorize this PC to access that office gateway.
          </p>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              className="input max-w-xs font-mono tracking-[0.12em]"
              inputMode="numeric"
              maxLength={8}
              placeholder="12345678"
              value={claimCode}
              onChange={(event) => setClaimCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
            />
            <Button variant="secondary" loading={claiming} disabled={!remote?.connected} onClick={claimGateway}>
              Pair gateway
            </Button>
          </div>

          <div className="mt-4 space-y-2">
            {pairedGateways.length === 0 ? (
              <p className="text-xs text-slate-400">No remote gateways paired yet.</p>
            ) : pairedGateways.map((item) => (
              <div key={item.gatewayId} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <StatusDot online={item.online} />
                  <span className="truncate font-mono text-xs text-slate-700">{item.gatewayId}</span>
                </div>
                <span className={`text-xs font-semibold ${item.online ? 'text-emerald-600' : 'text-slate-400'}`}>
                  {item.online ? 'Online' : 'Offline'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
