import { useEffect, useMemo, useState } from 'react';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { getSocket } from '../../services/socket';

function shortId(value) {
  const text = String(value || '');
  if (text.length <= 24) return text || 'Unknown gateway';
  return `${text.slice(0, 12)}…${text.slice(-8)}`;
}

function statusLabel(device) {
  return device?.connection_status?.status
    || device?.sync_status?.status
    || (device?.connection_status?.online ? 'connected' : 'disconnected');
}

function statusVariant(status) {
  if (['connected', 'realtime', 'polling', 'syncing'].includes(status)) return 'green';
  if (['connecting', 'reconnecting'].includes(status)) return 'yellow';
  if (['offline', 'error'].includes(status)) return 'red';
  return 'gray';
}

export default function RemoteGatewaysPanel() {
  const desktop = typeof window !== 'undefined' && !!window.amsDesktop?.isDesktop;
  const [gateways, setGateways] = useState([]);
  const [selectedGateway, setSelectedGateway] = useState('');
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(desktop);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);

  async function loadGateways() {
    if (!desktop) return;
    try {
      const status = await window.amsDesktop.gatewayStatus();
      const next = status?.remote?.gateways || [];
      setGateways(next);
      setSelectedGateway((current) => {
        if (current && next.some((item) => item.gatewayId === current)) return current;
        return next.find((item) => item.online)?.gatewayId || next[0]?.gatewayId || '';
      });
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Unable to load paired Gateways.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!desktop) return undefined;
    loadGateways();

    const socket = getSocket();
    if (!socket) return undefined;
    const onGateways = (next) => {
      setGateways(next || []);
      setSelectedGateway((current) => {
        if (current && (next || []).some((item) => item.gatewayId === current)) return current;
        return (next || []).find((item) => item.online)?.gatewayId || next?.[0]?.gatewayId || '';
      });
    };
    const onStatus = (status) => {
      if (Array.isArray(status?.gateways)) onGateways(status.gateways);
    };

    socket.on('remote-gateway:list', onGateways);
    socket.on('remote-gateway:status', onStatus);
    return () => {
      socket.off('remote-gateway:list', onGateways);
      socket.off('remote-gateway:status', onStatus);
    };
  }, [desktop]);

  const selected = useMemo(
    () => gateways.find((item) => item.gatewayId === selectedGateway) || null,
    [gateways, selectedGateway]
  );

  async function remoteCommand(action, deviceId = 0, payload = {}) {
    if (!selectedGateway) throw new Error('Select an office Gateway first.');
    const result = await window.amsDesktop.remoteCommand({
      gatewayId: selectedGateway,
      action,
      deviceId,
      payload,
    });
    if (!result?.ok) {
      const error = new Error(result?.error || 'Remote device command failed.');
      error.code = result?.code;
      throw error;
    }
    return result.result;
  }

  async function loadRemoteDevices() {
    setLoadingDevices(true);
    setMessage(null);
    try {
      const result = await remoteCommand('devices.list');
      setDevices(result?.devices || []);
      setMessage({ type: 'success', text: 'Office device inventory refreshed.' });
    } catch (error) {
      setDevices([]);
      setMessage({ type: 'error', text: error.message || 'Unable to load office devices.' });
    } finally {
      setLoadingDevices(false);
    }
  }

  useEffect(() => {
    setDevices([]);
    setMessage(null);
    if (selected?.online) loadRemoteDevices();
  }, [selectedGateway, selected?.online]);

  async function runAction(action, device) {
    const key = `${action}:${device.id}`;
    setBusy(key);
    setMessage(null);
    try {
      const result = await remoteCommand(action, device.id);
      if (action === 'device.test') {
        const test = result?.result || {};
        setMessage({
          type: 'success',
          text: `${device.name}: handshake OK${test.latency_ms != null ? ` · ${test.latency_ms} ms` : ''}.`,
        });
      } else if (action === 'attendance.pull') {
        const summary = result?.result?.summary || {};
        const sync = result?.result?.sync || {};
        setMessage({
          type: 'success',
          text: `${device.name}: pulled ${summary.totalRecords ?? sync.fetched ?? 0} record(s), imported ${sync.imported ?? 0}.`,
        });
      } else if (action === 'device.info') {
        const info = result?.info || {};
        setMessage({
          type: 'success',
          text: `${device.name}: ${info.device_name || info.name || info.model || 'device info received'}.`,
        });
      } else {
        setMessage({ type: 'success', text: `${device.name}: remote ${action.split('.')[1]} completed.` });
      }
      await loadRemoteDevices();
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'Remote device action failed.' });
    } finally {
      setBusy('');
    }
  }

  if (!desktop) return null;

  return (
    <Card
      title="Remote Office Gateways"
      subtitle="Reach biometric terminals through a paired office Desktop without exposing the terminal or its LAN to the internet."
      actions={
        <Button
          size="sm"
          variant="secondary"
          onClick={loadRemoteDevices}
          loading={loadingDevices}
          disabled={!selected?.online}
        >
          Refresh office devices
        </Button>
      }
    >
      {loading ? (
        <p className="text-sm text-slate-500">Loading paired Gateways…</p>
      ) : gateways.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5">
          <p className="text-sm font-semibold text-slate-800">No office Gateway paired</p>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Open Settings → Device Integration → Remote Access and enter the pairing code generated by the office Desktop.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1">
              <span className="label">Office Gateway</span>
              <select
                className="select"
                value={selectedGateway}
                onChange={(event) => setSelectedGateway(event.target.value)}
              >
                {gateways.map((item) => (
                  <option key={item.gatewayId} value={item.gatewayId}>
                    {shortId(item.gatewayId)} · {item.online ? 'Online' : 'Offline'}
                  </option>
                ))}
              </select>
            </label>
            <Badge variant={selected?.online ? 'green' : 'gray'} dot={selected?.online}>
              {selected?.online ? 'Gateway online' : 'Gateway offline'}
            </Badge>
          </div>

          {message && (
            <div className={`rounded-xl border px-4 py-3 text-sm ${
              message.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}>
              {message.text}
            </div>
          )}

          {!selected?.online ? (
            <p className="text-sm text-slate-500">
              This office Desktop is offline. Its biometric devices cannot be reached until the Gateway reconnects.
            </p>
          ) : loadingDevices ? (
            <p className="text-sm text-slate-500">Reading office device inventory…</p>
          ) : devices.length === 0 ? (
            <p className="text-sm text-slate-500">No biometric devices are configured on this office Gateway.</p>
          ) : (
            <div className="space-y-3">
              {devices.map((device) => {
                const status = statusLabel(device);
                return (
                  <div key={device.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">{device.name}</p>
                          <Badge variant={statusVariant(status)} dot={statusVariant(status) === 'green'}>
                            {status}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          {device.ip_address}:{device.port || 4370}
                          {device.model ? ` · ${device.model}` : ''}
                          {device.location ? ` · ${device.location}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="xs"
                          variant="secondary"
                          loading={busy === `device.test:${device.id}`}
                          disabled={!!busy}
                          onClick={() => runAction('device.test', device)}
                        >
                          Test
                        </Button>
                        <Button
                          size="xs"
                          variant="secondary"
                          loading={busy === `device.info:${device.id}`}
                          disabled={!!busy}
                          onClick={() => runAction('device.info', device)}
                        >
                          Info
                        </Button>
                        <Button
                          size="xs"
                          variant="secondary"
                          loading={busy === `device.connect:${device.id}`}
                          disabled={!!busy}
                          onClick={() => runAction('device.connect', device)}
                        >
                          Connect
                        </Button>
                        <Button
                          size="xs"
                          variant="secondary"
                          loading={busy === `attendance.pull:${device.id}`}
                          disabled={!!busy}
                          onClick={() => runAction('attendance.pull', device)}
                        >
                          Pull Logs
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          loading={busy === `device.disconnect:${device.id}`}
                          disabled={!!busy}
                          onClick={() => runAction('device.disconnect', device)}
                        >
                          Disconnect
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-xs leading-5 text-slate-500">
            Remote Pull Logs executes on the office Gateway and updates that office AMS database.
            It does not copy the office attendance database to this remote computer.
          </p>
        </div>
      )}
    </Card>
  );
}
