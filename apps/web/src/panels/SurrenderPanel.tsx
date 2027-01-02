import type { QueryEnv } from '@asl/engine';
import { hexName, locOf } from '@asl/rules';
import { counterImage } from '../game/assets';
import { countedNames, type PrisonerEntry, type SurrenderView } from '../game/prisoners';
import { t } from '../i18n';

interface Props {
  env: QueryEnv;
  view: SurrenderView;
  onChoose(entry: PrisonerEntry): void;
}

export function SurrenderPanel({ env, view, onChoose }: Props) {
  const names = (ids: string[]) =>
    countedNames(
      env,
      ids.map((id) => env.state.pieces[id]!),
    );
  return (
    <div className="surrender-panel">
      <div>
        {t('screen.surrender.stack', { units: names(view.units), hex: hexName(env, view.loc) })}
      </div>
      {view.receivers.length ? (
        <h3>{t('screen.surrender.guard')}</h3>
      ) : (
        <p className="hint">{t('screen.prisoner.noRoom')}</p>
      )}
      {view.receivers.map((r) => {
        const guard = env.state.pieces[r.action.to]!;
        const image = counterImage(guard.defId, false);
        const taken = r.action.units;
        const partial = taken.length < view.units.length;
        return (
          <button
            key={guard.id}
            className="surrender-guard"
            title={r.hint}
            onClick={() => onChoose(r)}
          >
            {image && <img src={image} alt="" />}
            <span className="surrender-unit">
              {r.guard} <span>{hexName(env, locOf(env.state, guard)!)}</span>
              {partial && <small>{names(taken)}</small>}
            </span>
            <strong>
              {partial
                ? t('screen.surrender.takeSome', { count: taken.length, total: view.units.length })
                : t('screen.surrender.accept')}
            </strong>
          </button>
        );
      })}
      {view.alternatives.map((entry) => (
        <button
          key={String(entry.action['unit'] ?? entry.action.type)}
          className={entry.danger ? 'ghost surrender-refuse' : ''}
          title={entry.hint}
          onClick={() => onChoose(entry)}
        >
          {entry.label}
        </button>
      ))}
    </div>
  );
}
