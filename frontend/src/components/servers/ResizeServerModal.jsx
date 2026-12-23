import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sliders, ShieldCheck, Link2, AlertTriangle, CheckCircle2, ArrowRight, Plug } from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { LoadingSpinner } from '../common/LoadingSpinner';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import api from '../../services/api';

const REQUESTER_ROLES = ['Platform Admin', 'DevOps / Infrastructure', 'Project Admin', 'Client Admin'];

const Stat = ({ label, value, hint }) => (
  <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#050505] border border-slate-200 dark:border-[#1f1f1f]">
    <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">{label}</div>
    <div className="text-sm font-bold text-slate-900 dark:text-white font-mono mt-0.5">{value}</div>
    {hint && <div className="text-[10px] text-slate-500 dark:text-[#666666] mt-0.5">{hint}</div>}
  </div>
);

/**
 * Resize planning + request (discovery doc §10). Shows real usage, the sizes the provider allows
 * with their cost difference, and creates a resize request that goes through approval and the
 * background job. Nothing changes on the server from this window directly.
 */
export const ResizeServerModal = ({ isOpen, server, onClose, onResizeCompleted }) => {
  const { user } = useAuth();
  const { success, error: showError } = useToast();
  const [plan, setPlan] = useState(null);
  const [windowDays, setWindowDays] = useState(7);
  const [isLoading, setIsLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [takeSnapshot, setTakeSnapshot] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [created, setCreated] = useState(null);
  const [integrations, setIntegrations] = useState([]);
  const [selectedIntId, setSelectedIntId] = useState('');
  const [instances, setInstances] = useState([]);
  const [loadingInstances, setLoadingInstances] = useState(false);
  const [selectedInstId, setSelectedInstId] = useState('');
  const [isLinking, setIsLinking] = useState(false);

  const canRequest = REQUESTER_ROLES.includes(user?.role);

  const loadPlan = async (daysOverride = windowDays) => {
    if (!server?._id) return;
    setIsLoading(true);
    try {
      const res = await api.get(`/servers/${server._id}/resize-options?days=${daysOverride}`);
      const data = res.data.data;
      setPlan(data);
      setSelected(data.candidates.find((c) => c.recommended)?.type || null);
      if (!data.link) {
        api
          .get('/integrations')
          .then((intRes) => setIntegrations(intRes.data?.data || []))
          .catch(() => setIntegrations([]));
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Could not load resize options');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !server?._id) return;
    setPlan(null);
    setWindowDays(7);
    setCreated(null);
    setReason('');
    setScheduledFor('');
    setTakeSnapshot(true);
    setSelectedIntId('');
    setInstances([]);
    setSelectedInstId('');
    loadPlan(7);
  }, [isOpen, server?._id]);

  useEffect(() => {
    if (!selectedIntId) {
      setInstances([]);
      setSelectedInstId('');
      return;
    }
    setLoadingInstances(true);
    api
      .get(`/integrations/${selectedIntId}/instances`)
      .then((res) => {
        const list = res.data?.data || [];
        setInstances(list);
        const match = list.find(
          (inst) =>
            (server?.network?.publicIp && inst.ip === server.network.publicIp) ||
            (server?.providerRef?.instanceId && String(inst.id) === String(server.providerRef.instanceId))
        );
        setSelectedInstId(match ? String(match.id) : list[0] ? String(list[0].id) : '');
      })
      .catch((err) => {
        showError(err.response?.data?.error || 'Could not fetch provider instances');
        setInstances([]);
      })
      .finally(() => setLoadingInstances(false));
  }, [selectedIntId]);

  const handleQuickLink = async () => {
    if (!selectedIntId || !selectedInstId || !server?._id) return;
    setIsLinking(true);
    try {
      await api.post(`/integrations/${selectedIntId}/link`, {
        links: [{ instanceId: selectedInstId, serverId: server._id }],
      });
      success('Server linked to provider account');
      await loadPlan();
    } catch (err) {
      showError(err.response?.data?.error || 'Could not link server to integration');
    } finally {
      setIsLinking(false);
    }
  };

  const money = useMemo(() => {
    const fmt = new Intl.NumberFormat([], { style: 'currency', currency: plan?.currency || 'USD' });
    return (v) => (v == null ? '—' : fmt.format(v));
  }, [plan?.currency]);

  const target = plan?.candidates.find((c) => c.type === selected);

  const submit = async (e) => {
    e.preventDefault();
    if (!plan?.executable) {
      showError(plan?.notExecutableReason || 'Link a provider account before submitting a resize');
      return;
    }
    if (!target) return showError('Choose a target plan first');
    if (!reason || reason.trim().length < 5) {
      return showError('Please enter a reason (at least 5 characters)');
    }
    setIsSubmitting(true);
    try {
      const res = await api.post(`/servers/${server._id}/resize-requests`, {
        targetPlan: target.type,
        reason,
        scheduledFor: scheduledFor ? new Date(scheduledFor).toISOString() : undefined,
        takeSnapshot,
      });
      setCreated(res.data.data);
      success(res.data.data.status === 'pending_approval' ? 'Resize requested — waiting for approval' : 'Resize queued');
      if (onResizeCompleted) onResizeCompleted();
    } catch (err) {
      showError(err.response?.data?.error || 'Could not create the resize request');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen || !server) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Resize server" subtitle={server.name} maxWidth="max-w-4xl">
      {isLoading || !plan ? (
        <LoadingSpinner label="Loading sizes and usage..." />
      ) : created ? (
        <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300">
          <div className="p-4 rounded-xl border border-emerald-600/40 bg-emerald-500/10 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <div className="font-bold text-slate-900 dark:text-white text-sm">
                {created.status === 'pending_approval' ? 'Request sent for approval' : 'Resize queued'}
              </div>
              <p className="text-slate-600 dark:text-slate-300 mt-1">
                {created.fromPlan?.type} → {created.toPlan.type} ({created.monthlyCostDelta >= 0 ? '+' : ''}
                {money(created.monthlyCostDelta)}/month).{' '}
                {created.status === 'pending_approval'
                  ? 'A second person (Platform Admin or DevOps) must approve it. Unapproved requests expire after 72 hours.'
                  : created.scheduledFor
                    ? `It will start at ${new Date(created.scheduledFor).toLocaleString()}.`
                    : 'It will start within a few seconds.'}
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Link to="/resize-requests" onClick={onClose}>
              <Button>Follow progress</Button>
            </Link>
            <Button variant="outline" onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5 text-xs text-slate-700 dark:text-slate-300">
          {/* Observation window selector */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-mono text-slate-500 dark:text-[#888888]">
              Observation window for utilization recommendation:
            </span>
            <div className="flex gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#111111] border border-slate-200 dark:border-[#222222]">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setWindowDays(d);
                    loadPlan(d);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono cursor-pointer transition-colors ${
                    windowDays === d
                      ? 'bg-white dark:bg-[#222222] text-slate-900 dark:text-white font-semibold'
                      : 'text-slate-500 dark:text-[#888888] hover:text-black dark:hover:text-white'
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>

          {/* Current state */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Current plan" value={plan.current.type || '—'} hint={`${plan.current.vcpu ?? '—'} vCPU · ${plan.current.ramGb ?? '—'} GB RAM`} />
            <Stat label="Current price" value={`${money(plan.current.priceMonthly)}/mo`} hint={plan.current.priceSource.replace('-', ' ')} />
            <Stat
              label={`CPU · ${plan.windowDays || windowDays} days`}
              value={plan.utilization ? `${plan.utilization.p95Cpu ?? '—'}% p95` : 'No data'}
              hint={plan.utilization ? `avg ${plan.utilization.avgCpu ?? '—'}%` : 'needs the agent'}
            />
            <Stat
              label={`Memory · ${plan.windowDays || windowDays} days`}
              value={plan.utilization ? `${plan.utilization.p95Memory ?? '—'}% p95` : 'No data'}
              hint={plan.utilization ? `avg ${plan.utilization.avgMemory ?? '—'}%` : 'needs the agent'}
            />
          </div>

          <div className="p-3 rounded-lg border border-slate-200 dark:border-[#1f1f1f] bg-slate-50 dark:bg-[#050505] text-slate-700 dark:text-slate-300">
            <span className="font-bold text-slate-900 dark:text-white">{plan.recommendation.action}: </span>
            {plan.recommendation.message}
          </div>

          {/* Link / approval / downtime */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#050505] border border-slate-200 dark:border-[#1f1f1f] flex gap-2">
              <Link2 className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Provider</div>
                <div className="text-slate-500 dark:text-[#888888]">
                  {plan.link ? `${plan.link.provider} · ${plan.link.integrationName}` : 'Not linked — plan only'}
                </div>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#050505] border border-slate-200 dark:border-[#1f1f1f] flex gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Approval</div>
                <div className="text-slate-500 dark:text-[#888888]">
                  {plan.requiresApproval ? 'Production: a second person must approve' : 'Not required for this environment'}
                </div>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#050505] border border-slate-200 dark:border-[#1f1f1f] flex gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Downtime</div>
                <div className="text-slate-500 dark:text-[#888888]">
                  {plan.downtime}
                  {plan.link && !plan.supportsDowngrade ? ' · upgrade only, cannot be undone' : ''}
                </div>
              </div>
            </div>
          </div>

          {plan.activeRequest && (
            <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400">
              This server already has a resize request ({plan.activeRequest.status.replace('_', ' ')} →{' '}
              {plan.activeRequest.toPlan?.type}).{' '}
              <Link to="/resize-requests" className="underline" onClick={onClose}>
                View it
              </Link>
            </div>
          )}
          {!plan.executable && (
            <div className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-amber-800 dark:text-amber-200 leading-relaxed">
                  <span className="font-semibold">Action required: </span>
                  {plan.notExecutableReason}
                </div>
                <Link
                  to="/integrations"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs shrink-0 transition-colors"
                >
                  <Plug className="w-3.5 h-3.5" />
                  <span>Link Provider Account</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              {!plan.link && integrations.length > 0 && (
                <div className="pt-2 border-t border-amber-500/20 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <select
                    value={selectedIntId}
                    onChange={(e) => setSelectedIntId(e.target.value)}
                    className="flex-1 px-2.5 py-1.5 rounded bg-white dark:bg-black border border-slate-200 dark:border-[#222222] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">Quick-link existing provider integration...</option>
                    {integrations.map((intg) => (
                      <option key={intg._id} value={intg._id}>
                        {intg.name} ({intg.provider})
                      </option>
                    ))}
                  </select>

                  {selectedIntId && (
                    <select
                      value={selectedInstId}
                      disabled={loadingInstances}
                      onChange={(e) => setSelectedInstId(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded bg-white dark:bg-black border border-slate-200 dark:border-[#222222] text-xs font-mono text-slate-900 dark:text-white"
                    >
                      {loadingInstances ? (
                        <option value="">Loading instances...</option>
                      ) : instances.length === 0 ? (
                        <option value="">No instances found</option>
                      ) : (
                        instances.map((inst) => (
                          <option key={inst.id} value={inst.id}>
                            {inst.label} ({inst.ip || inst.id})
                          </option>
                        ))
                      )}
                    </select>
                  )}

                  {selectedIntId && selectedInstId && (
                    <Button type="button" size="xs" onClick={handleQuickLink} isLoading={isLinking}>
                      Link Now
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Sizes */}
          <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-[#1f1f1f]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-[#050505] text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888] border-b border-slate-200 dark:border-[#1f1f1f]">
                <tr>
                  <th className="text-left font-medium p-2 w-8" />
                  <th className="text-left font-medium p-2">Plan</th>
                  <th className="text-right font-medium p-2">vCPU</th>
                  <th className="text-right font-medium p-2">RAM</th>
                  <th className="text-right font-medium p-2">Disk</th>
                  <th className="text-right font-medium p-2">Price</th>
                  <th className="text-right font-medium p-2">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1f1f1f] font-mono">
                {plan.candidates.map((c) => (
                  <tr
                    key={c.type}
                    onClick={() => setSelected(c.type)}
                    className={`cursor-pointer transition-colors ${selected === c.type ? 'bg-slate-200 dark:bg-[#1a1a1a]' : 'hover:bg-slate-50 dark:hover:bg-[#111111]'}`}
                  >
                    <td className="p-2">
                      <input type="radio" name="plan" checked={selected === c.type} onChange={() => setSelected(c.type)} aria-label={c.type} />
                    </td>
                    <td className="p-2 text-slate-900 dark:text-white">
                      {c.type}
                      {c.recommended && <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/10 text-slate-800 dark:text-white border border-slate-300 dark:border-white/20 text-[10px] font-sans">recommended</span>}
                    </td>
                    <td className="p-2 text-right">{c.vcpu}</td>
                    <td className="p-2 text-right">{c.ramGb} GB</td>
                    <td className="p-2 text-right">{c.diskGb} GB</td>
                    <td className="p-2 text-right text-slate-900 dark:text-white">{money(c.priceMonthly)}/mo</td>
                    <td className={`p-2 text-right ${c.monthlyCostDelta > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {c.monthlyCostDelta > 0 ? '+' : ''}
                      {money(c.monthlyCostDelta)}
                    </td>
                  </tr>
                ))}
                {!plan.candidates.length && (
                  <tr>
                    <td colSpan={7} className="p-3 font-sans text-slate-500">No other sizes available for this server.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Request */}
          {canRequest && !plan.activeRequest ? (
            <div className={`grid grid-cols-1 md:grid-cols-3 gap-3 ${!plan.executable ? 'opacity-60' : ''}`}>
              <div className="md:col-span-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-slate-500 dark:text-[#888888]">Reason *</span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {['Right-sizing idle capacity', 'Memory / CPU pressure', 'Scheduled scaling'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={!plan.executable}
                        onClick={() => setReason(preset)}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-[#222222] bg-slate-100 dark:bg-[#111111] hover:border-slate-400 dark:hover:border-[#444444] text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={2}
                  disabled={!plan.executable}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Memory p95 above 85% all week; checkout slowing down"
                  className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors disabled:cursor-not-allowed"
                />
              </div>
              <div className="space-y-2">
                <label className="block">
                  <span className="text-slate-500 dark:text-[#888888]">Run at (optional)</span>
                  <input
                    type="datetime-local"
                    disabled={!plan.executable}
                    value={scheduledFor}
                    onChange={(e) => setScheduledFor(e.target.value)}
                    className="mt-1 w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] text-slate-900 dark:text-white focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors disabled:cursor-not-allowed"
                  />
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    disabled={!plan.executable}
                    checked={takeSnapshot}
                    onChange={(e) => setTakeSnapshot(e.target.checked)}
                  />
                  Take a snapshot first
                </label>
              </div>
            </div>
          ) : (
            !canRequest && <p className="text-slate-500">Your role can view resize plans but not request a resize.</p>
          )}

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f] flex-wrap">
            <div className="text-slate-500 dark:text-[#888888]">
              {target ? (
                <>
                  {plan.current.type} → <span className="text-slate-900 dark:text-white font-mono">{target.type}</span> ·{' '}
                  <span className={target.monthlyCostDelta > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                    {target.monthlyCostDelta > 0 ? '+' : ''}
                    {money(target.monthlyCostDelta)}/month
                  </span>
                </>
              ) : (
                <span>Select a target plan above</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={onClose}>Close</Button>
              {canRequest && (
                <Button
                  type="submit"
                  disabled={!plan.executable || !!plan.activeRequest || !target || isSubmitting}
                  isLoading={isSubmitting}
                  title={
                    plan.activeRequest
                      ? 'A resize request is already active for this server'
                      : !plan.executable
                        ? plan.notExecutableReason
                        : !target
                          ? 'Select a target size first'
                          : undefined
                  }
                  leftIcon={<Sliders className="w-3.5 h-3.5" />}
                >
                  {plan.activeRequest
                    ? 'Resize Active'
                    : !plan.link
                      ? 'Link Provider to Resize'
                      : !plan.executable
                        ? 'Resize Disabled'
                        : plan.requiresApproval
                          ? 'Request Approval'
                          : 'Queue Resize'}
                </Button>
              )}
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
};
