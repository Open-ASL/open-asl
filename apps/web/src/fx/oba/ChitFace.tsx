import type { CSSProperties } from 'react';
import { OBA_CHIT_WORD_BAND, obaChitImage } from '../../game/assets';
import { t } from '../../i18n';

/**
 * A Battery Access chit's face (ASLRB C1.21): the black (Access) or red (No Access) art with its word written in the band
 * under the diamond in the player's language, or the shared back. `size` in px; `hd` art above 96 px.
 */
export function ChitFace({ color, size, word = true, className = '', style }: { color: 'black' | 'red' | 'back'; size: number; word?: boolean; className?: string; style?: CSSProperties }) {
  const B = OBA_CHIT_WORD_BAND;
  const text = color === 'black' ? t('fx.oba.chit.access') : color === 'red' ? t('fx.oba.chit.noAccess') : '';
  // Squeezed to the band only when the word would run past it (a rough Oswald width: 0.5 em a letter).
  const long = text.length * B.size * 0.52 > B.maxWidth;
  return (
    <svg className={`oba-chit ${color} ${className}`} width={size} height={size} viewBox="0 0 48 48" style={style} role="img" aria-label={text || t('fx.oba.chit.back')}>
      <image href={obaChitImage(color, size > 96)} width="48" height="48" />
      {word && text && (
        <text x={B.x} y={B.baseline} fontSize={B.size} textAnchor="middle" className="oba-chit-word" {...(long ? { textLength: B.maxWidth, lengthAdjust: 'spacingAndGlyphs' } : {})}>
          {text}
        </text>
      )}
    </svg>
  );
}
