import type { Ctx, Decision, RuleBuilder } from '@asl/engine';
export const choiceKind = 'asl.scenarioChoice';
interface Option {
  value: string;
  label: string;
}
export const optionsOf = (d: Decision) => (d.data?.['options'] as Option[] | undefined) ?? [];
export function offer(
  ctx: Ctx,
  owner: string,
  order: string,
  prompt: string,
  values: (string | Option)[],
  data: Record<string, unknown> = {},
) {
  if (!values.length) throw Error('No legal choices for ' + order);
  const options = values.map((v) => (typeof v === 'string' ? { value: v, label: v } : v));
  ctx.pushDecision({
    owner,
    kind: choiceKind,
    deadlineClass: 'setup',
    data: { order, prompt, options, ...data },
  });
}
export function record(ctx: Ctx, key: string, value: string, owner?: string) {
  ctx.emit('asl.' + key, { value, ...(owner ? { owner } : {}) });
}
export function installOrders(r: RuleBuilder) {
  // Even the options for a secret tunnel or interrogation can give away
  // the position. Only the player making that decision needs the prompt.
  r.redact({
    id: 'asl.scenarioChoice.private',
    redactDecision(d, viewer) {
      return d.kind === choiceKind && d.owner !== viewer ? { ...d, data: {} } : d;
    },
    events: ['decision.pushed'],
    redactEvent(ev, viewer) {
      const { decision: d } = ev.payload as { decision: Decision };
      return d.kind === choiceKind && d.owner !== viewer ? null : ev;
    },
  });
  for (const [key, side] of Object.entries({
    'tunnel.entrance': 'ge',
    'tunnel.exit': 'ge',
    'hotel.observer': 'br',
    'garrison.alert': '',
    'deck.secret': 'br',
    'deck.markers': '',
    'pp.rubbleVictory': '',
  })) {
    const type = 'asl.' + key;
    r.event<{ value: string }>({
      type,
      apply(d, p) {
        d.ext[type] = p.value;
      },
    });
    if (side)
      r.redact({
        id: type + '.private',
        ext: type,
        events: [type],
        redactExt: (slice, viewer) => (viewer === side ? slice : undefined),
        redactEvent: (ev, viewer) => (viewer === side ? ev : null),
      });
  }
}
