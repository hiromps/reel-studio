// クラウド版：映像つきで編集したいときの出口。
//
// クラウドには動画もサムネも置いていない（docs/local-storage.md）ので、カットは「?」のままになる。
// PC でスマホ用の口（Tailscale。docs/remote.md）を開いてあれば、同じ案件を PC 版で開くボタンを出す。
// PC 版は PC のファイルをそのまま見るので、移る前にクラウドの最新を PC に取り込ませる（sync ジョブ）。
import React, {useState} from 'react';
import {openOnPcHref} from '@shared/remote';
import {api, type Job} from '../api';
import {useStudio} from '../state/store';

/** sync ジョブを待つ上限。PC のワーカーは手が空いていると 15 秒おきにしか見に来ない */
const SYNC_WAIT_MS = 30_000;
const POLL_MS = 1_500;
const settled = (status: Job['status']) => status === 'done' || status === 'failed' || status === 'cancelled';

export const OpenOnPc: React.FC = () => {
  const s = useStudio();
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const worker = s.config?.worker;
  const url = worker?.remoteUrl;
  if (!s.isCloud || hidden || !url) return null;

  const open = async () => {
    if ((Object.keys(s.files) as (keyof typeof s.files)[]).some((k) => s.files[k].dirty)) {
      s.toast('未保存の変更があります。保存してから開いてください', 'error');
      return;
    }
    setBusy(true);
    try {
      // ここで保存した内容を PC に届けてから移る。届かなくても開く（PC 側が 5 分ごとに取り込む）
      const job = s.active ? await s.addJob('sync', {}, s.active, {quiet: true}) : null;
      const until = Date.now() + SYNC_WAIT_MS;
      while (job && Date.now() < until) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        const now = await api.get<Job>(`/api/jobs/${job.id}`).catch(() => null);
        if (!now || settled(now.data.status)) break;
      }
    } catch {
      /* 同期を頼めなくても開く */
    } finally {
      window.location.assign(openOnPcHref(url, s.active));
    }
  };

  return (
    <div className="preview-warn open-on-pc">
      <span>
        この画面（クラウド版）には動画とサムネを置いていません。PC 版を開くと、映像を見ながら編集できます（スマホの Tailscale を入にしてください）。
        {!worker?.online && ' いまは PC が未接続です。PC で Reel Studio を起動してから開いてください。'}
      </span>
      <button className="small primary" disabled={busy || !worker?.online} onClick={() => void open()}>
        {busy ? 'PC に同期中…' : '映像つきで開く'}
      </button>
      <button className="small" aria-label="案内を閉じる" onClick={() => setHidden(true)}>
        ×
      </button>
    </div>
  );
};
