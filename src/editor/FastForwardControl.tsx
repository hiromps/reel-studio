// カットの早送り（2 倍超〜8 倍）の選択。元の尺 → 早送り後の尺を見せる。
// 早送り中は元の音を無音にして書き出す（会話・発話のあるカットでは使えない）。
import React from 'react';
import type {Cut} from '@shared/schema';
import {FASTFORWARD_RATES, isFastForward} from '@shared/timeline';

type Props = {
  cut: Cut;
  /** 早送りを選べない理由（会話クリップなど）。あれば選択を無効にしてこの文を見せる */
  blockedReason?: string;
  onChange: (rate: number | null) => void;
};

const sec = (n: number): string => `${n.toFixed(2)}s`;

export const FastForwardControl: React.FC<Props> = ({cut, blockedReason, onChange}) => {
  const rate = cut.playbackRate ?? 1;
  const fast = isFastForward(cut);
  const sourceSec = cut.outSec - cut.inSec;
  return (
    <label title="2 倍を超える早送り。元の音は無音になります。会話のあるカットでは使えません">
      早送り
      <select
        value={fast ? String(rate) : ''}
        disabled={!!blockedReason && !fast}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      >
        <option value="">なし</option>
        {FASTFORWARD_RATES.map((r) => (
          <option key={r} value={r}>
            {r} 倍
          </option>
        ))}
        {fast && !FASTFORWARD_RATES.includes(rate) && <option value={rate}>{rate} 倍</option>}
      </select>
      {fast ? (
        <span className="hint">
          元 {sec(sourceSec)} → 早送り後 <b>{sec(sourceSec / rate)}</b>（無音）
        </span>
      ) : blockedReason ? (
        <span className="hint">{blockedReason}</span>
      ) : null}
    </label>
  );
};
