import type { HoldType, Step } from '../types';
import { parseSignature } from '../planner/signature';

type L = { ja: string; en: string };

export const GRIP_TIPS: Record<HoldType, L> = {
  jug: { ja: '指を深くかけて、握りすぎない。', en: 'Wrap your fingers around the hold. Relax your grip.' },
  pocket: { ja: '何本入るかは写真では分からない。入る指で深く。', en: 'The photo can’t tell how many fingers fit. Go deep with what fits.' },
  crimp: { ja: 'オープンか半クリンプで。親指は添えるだけ。', en: 'Open hand or half crimp. Let the thumb rest.' },
  foothold: { ja: 'つま先で踏んで、乗り込んでから体重を移す。', en: 'Toe in, then shift your weight onto it.' },
  pinch: { ja: '親指と残りの指で挟む。', en: 'Squeeze between thumb and fingers.' },
  sloper: { ja: '手のひらで押さえて、腰を落とす。', en: 'Palm it and keep your hips low.' },
  sidepull: { ja: '体を反対側に倒し、対角の足で踏んばる。', en: 'Lean away and push with the opposite foot.' },
  undercling: { ja: '手のひらを上に。先に足を上げてから引く。', en: 'Palm up. Raise your feet first, then pull.' },
  volume: { ja: '手でも足でも使える。面に体重を乗せる。', en: 'Hands or feet. Press your weight into the face.' },
  unknown: { ja: '形が読めない。触って確かめてから体重を預ける。', en: 'Shape unclear. Test it before you commit.' },
};

export const COORD_TIPS = {
  barnDoor: { ja: '対角の足で踏んばってから手を出す。', en: 'Push with the opposite foot before you reach.' },
  lockOff: { ja: 'ここは肘が曲がるので、足で押して腕の負担を減らす。', en: 'Your elbow bends here. Push through your feet to ease the load.' },
  stance: { ja: '足を寄せて、片足に乗り込む。', en: 'Bring your feet closer and stand on one.' },
  highStep: { ja: '先に足を上げて、腰を壁に寄せる。', en: 'Step up first and bring your hips to the wall.' },
} satisfies Record<string, L>;

export const TECHNIQUES: Record<string, L & { key: string }> = {
  diagonal: { key: 'diagonal', ja: '対角支持', en: 'Diagonal support' },
  straightArms: { key: 'straightArms', ja: '腕を伸ばす', en: 'Straight arms' },
  feetTogether: { key: 'feetTogether', ja: '足を寄せる', en: 'Feet together' },
  feetFirst: { key: 'feetFirst', ja: '足から上げる', en: 'Feet first' },
};

const STRAIN_TIPS = {
  hip: { ja: '膝を外に開く。', en: 'Turn your knee out.' },
  knee: { ja: '腰を壁から離して膝の空間を作る。', en: 'Push your hips back to make room for the knee.' },
  elbow: { ja: '足に体重を移して、肘の負担を減らす。', en: 'Shift weight onto your feet to ease elbow strain.' },
  shoulder: { ja: '体を寄せてから手を出す。', en: 'Bring your body closer before reaching.' },
};

export function coachNote(step: Step, type: HoldType, mobility: number, grip = GRIP_TIPS[type]): { ja: string; en: string; refs: string[] } {
  const parts: L[] = [];
  const refs: string[] = [`grip:${type}`];
  const sig = step.signature ? parseSignature(step.signature) : null;
  if (sig?.bucket === '0.85+') {
    parts.push(COORD_TIPS.highStep);
    refs.push('tech:feetFirst');
  }
  parts.push(step.movingLimb?.endsWith('F') ? GRIP_TIPS.foothold : grip);
  const c = step.coordination;
  if (c && c.barnDoor >= 0.6) {
    parts.push(COORD_TIPS.barnDoor);
    refs.push('tech:diagonal');
  } else if (c && c.lockOff >= 0.3) {
    parts.push(COORD_TIPS.lockOff);
    refs.push('tech:straightArms');
  } else if (c && c.stanceWidth > 2.5 * mobility) {
    parts.push(COORD_TIPS.stance);
    refs.push('tech:feetTogether');
  }
  if (step.strain >= 0.6 && !(step.strainJoint === 'elbow' && parts.includes(COORD_TIPS.lockOff)))
    parts.push(STRAIN_TIPS[step.strainJoint]);
  if (step.hipOut >= 0.999) parts.push({ ja: '足に乗ったら腰を壁に戻す。', en: 'Once on the foot, bring your hips back in.' });
  return { ja: parts.map((p) => p.ja).join(''), en: parts.map((p) => p.en).join(' '), refs };
}
