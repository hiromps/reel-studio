import React, {useRef, useState} from 'react';
import {api} from '../api';
import {useStudio} from '../state/store';

export function FinishedClipExport({final, mixed, pcRender}: {final: boolean; mixed: boolean; pcRender: boolean}) {
  const s = useStudio();
  const [folder, setFolder] = useState('');
  const [source, setSource] = useState<'final' | 'mixed'>('mixed');
  const [withoutTelops, setWithoutTelops] = useState(true);
  const [picking, setPicking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const canPickFolder = /^Win/i.test(navigator.platform);
  const hasVideo = final || mixed;
  const useMixed = mixed && (!final || source === 'mixed');
  const job = s.jobs.find(j => j.slug === s.active && j.type === 'export-finished-clips');
  const running = job?.status === 'queued' || job?.status === 'running';
  const result = job?.status === 'done' ? job.result as {folder: string; names: string[]; music?: number; effects?: number; telops?: number; telopText?: string; withoutTelops?: boolean; narration?: boolean} | undefined : undefined;
  const telopText = result?.telopText;

  const copyTelops = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      s.toast('テロップの本文をコピーしました', 'ok');
    } catch {
      s.toast('保存先の「04_テロップ」から「コピペ用.txt」を開いてください', 'error');
    }
  };

  const pickFolder = async () => {
    setPicking(true);
    try {
      const {data} = await api.post<{path: string | null}>('/api/pick-folder', {initial: folder || undefined, purpose: 'save-clips'});
      if (data.path) setFolder(data.path);
    } catch (error) {
      s.toast((error as Error).message, 'error');
    } finally {
      setPicking(false);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!hasVideo || !folder.trim() || running || picking || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await s.addJob('export-finished-clips', {folder: folder.trim(), mixed: useMixed, withoutTelops}, undefined, {quiet: true});
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <section className="card" aria-labelledby="finished-clip-export-title">
      <h2 id="finished-clip-export-title">外部共有用に一括保存</h2>
      {hasVideo ? (
        <form onSubmit={save}>
          <p className="hint">連番付きクリップ、音声素材、コピペ用テロップ、完成見本、カット一覧をまとめて保存します。</p>
          <div className="row">
            <label>映像のテロップ
              <select value={withoutTelops ? 'none' : 'keep'} onChange={event => setWithoutTelops(event.target.value === 'none')} disabled={running || submitting}>
                <option value="none">テロップなし（素材用）</option>
                <option value="keep">テロップあり（完成動画のまま）</option>
              </select>
            </label>
            {final && mixed && (
              <label>使う音声
                <select value={source} onChange={event => setSource(event.target.value === 'mixed' ? 'mixed' : 'final')} disabled={running || submitting}>
                  <option value="mixed">完成品（音声・効果音入り）</option>
                  <option value="final">本番レンダー（素材音声）</option>
                </select>
              </label>
            )}
          </div>
          {!useMixed && <p className="hint">
            {mixed
              ? 'ナレーション・音楽・効果音も保存するには、音声を合成した完成品を選んでください。'
              : <>ナレーション・音楽・効果音も保存するには、<a href="#mix-delivery">音声・効果音を反映（mix）</a>で完成品を作ってください。</>}
          </p>}
          <div className="row">
            <label>保存先フォルダ
              <input value={folder} onChange={event => setFolder(event.target.value)} spellCheck={false} disabled={picking || running || submitting} />
            </label>
            {canPickFolder && <button type="button" onClick={() => void pickFolder()} disabled={picking || running || submitting}>{picking ? '選択中…' : 'フォルダを選択'}</button>}
            <button type="submit" className="primary" disabled={!folder.trim() || picking || running || submitting}>
              {submitting || running ? '保存中…' : '素材を一括保存'}
            </button>
          </div>
          {running && <p role="status">{job.progress?.total ? `${job.progress.done} / ${job.progress.total} クリップを処理済み` : job.progress?.phase ?? '書き出しを準備中…'}</p>}
          {result && <div role="status">
            <p>クリップ {result.names.length} 本{result.withoutTelops ? '（テロップなし）' : ''}{result.music !== undefined && `、音楽 ${result.music} 曲、効果音 ${result.effects} ファイル、テロップ ${result.telops} 件`}を保存しました。</p>
            {result.narration !== undefined && <p className="hint">{result.narration ? 'ナレーションWAV、' : ''}完成見本とカット一覧も保存しました。</p>}
            <p className="hint">{result.folder}</p>
          </div>}
          {telopText && navigator.clipboard && <button type="button" onClick={() => void copyTelops(telopText)}>テロップの本文をコピー</button>}
          {job?.status === 'failed' && <p className="error" role="alert">{job.error ?? '素材の保存に失敗しました'}</p>}
          {job?.status === 'cancelled' && <p role="status">素材の保存を中断しました</p>}
        </form>
      ) : (
        <p className="hint">
          {pcRender
            ? '先に「レンダー（手動）」で「本番レンダー（完成動画）」を実行してください。'
            : '「書き出す場所」で「PCで書き出し」を選び、「本番レンダー（完成動画）」を実行してください。'}
        </p>
      )}
    </section>
  );
}
