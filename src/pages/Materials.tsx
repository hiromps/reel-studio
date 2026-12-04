// Materials：素材カタログの閲覧・タグ編集・フック／NG／区間の指定（保存先は catalog.json）。
// 並べる作業（cuts.json）は Timeline 画面の編集エディタで行う。
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {api} from '../api';
import {useStudio} from '../state/store';
import {EmptyState} from '../components/EmptyState';
import {AiJobStatus} from '../components/AiJobStatus';
import {AiModelSelect, useAiModel} from '../hooks/useAiModel';
import {usageBySrc} from '../components/track';
import {TriageMode} from '../components/TriageMode';
import {MosaicCard, MosaicClipSection, mediaVersion, useMosaicForm} from '../components/MosaicPanel';
import {UploadMaterials} from '../components/UploadMaterials';
import {PreviewReady} from '../components/PreviewReady';
import {OpenOnPc} from '../components/OpenOnPc';
import {ClipEditor} from '../components/ClipEditor';
import {bulkQuickTrim} from '../components/bulkTrim';
import {useUndo} from '../hooks/useUndo';
import {useHotkeys} from '../hooks/useHotkeys';
import {localDate} from '@shared/time';
import type {Catalog, Clip, ClipKind, ClipTags} from '@shared/schema';
import {KIND_LABEL} from '../editor/labels';
import {colorFilter, isDefaultColor} from '@shared/color';
import {CloudRenderCard} from '../components/CloudRender';
import {readPref, writePref} from '../hooks/usePref';
import {MATERIALS_PARENT_PREF} from '../components/projectList';
import {folderNameOf, isFixedOriginal, parentDirOf, type FixedMaterials, type MaterialsFolders} from '@shared/project-from-folder';

const KINDS: ClipKind[] = ['exterior', 'signage', 'interior', 'menu', 'cooking', 'serving', 'eating', 'sizzle', 'person', 'conversation', 'detail', 'other'];

const defaultTags = (clip: Clip): ClipTags => ({
  kind: 'other',
  signage: false,
  signageSize: 'none',
  angle: 'mid',
  motion: 'handheld',
  sizzleScore: 3,
  quality: 3,
  hasSpeech: false,
  subject: '',
  description: clip.slug,
  source: 'user',
  taggedAt: new Date().toISOString(),
});

type Filter = 'all' | 'untagged' | 'hook' | 'ng' | 'unused' | 'mosaic';

export const MaterialsPage: React.FC<{onTab: (t: 'projects' | 'brief' | 'timeline' | 'settings') => void}> = ({onTab}) => {
  const s = useStudio();
  const catalog = s.files.catalog.data;
  const cuts = s.files.cuts.data;
  const [selected, setSelected] = useState<string | null>(null);
  const [materialsDir, setMaterialsDir] = useState('');
  /** クラウド版で、スマホから上げた動画を置く uploads 配下のフォルダ名 */
  const [uploadFolder, setUploadFolder] = useState('');
  const [picking, setPicking] = useState(false);
  const [slugDraft, setSlugDraft] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [triageIds, setTriageIds] = useState<string[] | null>(null);
  /** 詳細欄の切り出し枠を大きくしているか（選別モードの「枠を大きく」と同じ） */
  const [bigStage, setBigStage] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const clip = useMemo(() => catalog?.clips.find((c) => c.id === selected) ?? null, [catalog, selected]);
  const untagged = catalog?.clips.filter((c) => !c.tags && !c.user.ng).length ?? 0;
  const fixedInCatalog = catalog?.clips.filter((c) => isFixedOriginal(c.original)).length ?? 0;
  const [aiModel, setAiModel] = useAiModel();
  const [mosaicForm, setMosaicForm] = useMosaicForm();
  const aiJob = s.jobs.find((j) => (j.status === 'running' || j.status === 'queued') && j.type === 'ai-tag' && j.slug === s.active);
  const aiBusy = s.jobs.some((j) => (j.status === 'running' || j.status === 'queued') && j.type.startsWith('ai-') && j.slug === s.active);
  const staleTag = !s.supportsJob('ai-tag');
  const RESTART_HINT = 'Reel Studio を再起動してください（画面だけ新しく、サーバーが古いプロセスです）';

  // ── 取り消し（元に戻す）─────────────────────────────────────
  // catalog.json 丸ごとを 1 手として積む。案件を切り替えたら履歴は捨てる。
  const history = useUndo<Catalog>({resetKey: s.active});
  /** 保存済みの状態。取り消しでここまで戻ったら「未保存」の印を消す */
  const baseline = useRef<Catalog | null>(null);
  useEffect(() => {
    if (!s.files.catalog.dirty) baseline.current = catalog;
  }, [s.files.catalog.dirty, s.files.catalog.etag, catalog]);

  const setCatalog = (next: Catalog, opt?: {dirty?: boolean}) => s.setFile('catalog', next, opt);
  /** historyKey が同じ変更が続いている間（ドラッグ・文字入力）は、取り消し 1 手にまとまる */
  const updateClip = (id: string, patch: (c: Clip) => Clip, historyKey?: string) => {
    if (!catalog) return;
    history.push(catalog, historyKey);
    setCatalog({...catalog, clips: catalog.clips.map((c) => (c.id === id ? patch(c) : c))});
  };
  const setTags = (id: string, patch: Partial<ClipTags>, historyKey?: string) =>
    updateClip(id, (c) => ({...c, tags: {...(c.tags ?? defaultTags(c)), ...patch, source: 'user', taggedAt: new Date().toISOString()}}), historyKey);
  const setUser = (id: string, patch: Partial<Clip['user']>) => updateClip(id, (c) => ({...c, user: {...c.user, ...patch}}));

  const step = (dir: 'undo' | 'redo') => {
    if (!catalog) return;
    const snap = dir === 'undo' ? history.undo(catalog) : history.redo(catalog);
    if (!snap) return;
    setCatalog(snap, {dirty: snap !== baseline.current});
  };
  const undo = () => step('undo');
  const redo = () => step('redo');

  useHotkeys([
    {key: 'z', ctrl: true, handler: undo},
    {key: 'z', ctrl: true, shift: true, handler: redo},
    {key: 'y', ctrl: true, handler: redo},
    {key: 's', ctrl: true, inInputs: true, handler: () => void s.saveFile('catalog')},
    // 切り出し枠の大小。選別モードと同じキーにする
    {key: 'z', handler: () => setBigStage((v) => !v)},
    // 選別モードは自前でキーを見ている（同じキーを二重に処理しない）
  ], !triageIds);

  // alias コピーは元の src に寄せて数える
  const aliasMap = useMemo(() => new Map((cuts?.meta?.aliases ?? []).map((a) => [a.to, a.from])), [cuts]);
  const usage = useMemo(() => usageBySrc(cuts, (src) => aliasMap.get(src) ?? src), [cuts, aliasMap]);

  // 読み込み待ち・読み込み中のカタログ実行（案件一覧の「素材フォルダから案件を作る」で積まれたものを含む）
  const catalogJob = s.jobs.find((j) => (j.status === 'running' || j.status === 'queued') && j.type === 'catalog' && j.slug === s.active);
  const catalogJobDir = typeof catalogJob?.params?.materialsDir === 'string' ? catalogJob.params.materialsDir : '';
  // 入力が空なら既存 catalog の素材フォルダ、それも無ければ読み込み中のフォルダを使う
  const effectiveDir = (materialsDir.trim() || catalog?.materialsDir || catalogJobDir || '').replace(/[\\/]+$/, '');
  const uploadsRoot = (s.config?.uploadsRoot ?? '').replace(/[\\/]+$/, '');
  const sep = (uploadsRoot || effectiveDir).includes('\\') ? '\\' : '/';
  const folderName = effectiveDir ? effectiveDir.split(/[\\/]/).filter(Boolean).pop() ?? '' : '';
  // 末尾の区切り文字は落とす（付けたままだと rtl 表示で先頭に回り込む）
  const parentDir = effectiveDir ? effectiveDir.slice(0, effectiveDir.length - folderName.length).replace(/[\\/]+$/, '') : '';

  // 固定素材フォルダ（Settings のフォルダ。毎回の案件に入れるロゴ・外観など）。
  // チェックの既定は案件の前回の選択 → 入れる。外した案件は次の再読み込みでも外れたまま
  const [fixed, setFixed] = useState<FixedMaterials | null>(null);
  const [includeFixedDraft, setIncludeFixed] = useState<boolean | null>(null);
  const includeFixed = includeFixedDraft ?? catalog?.includeFixed ?? true;
  const loadFixed = async () => {
    try {
      const d = (await api.get<FixedMaterials>('/api/fixed-materials')).data;
      // 古いサーバー・別の応答（クラウド等）では欄を出さない
      setFixed(d && typeof d.dir === 'string' && Array.isArray(d.videos) ? d : null);
    } catch {
      setFixed(null); // 古いサーバーには無い。欄が出ないだけで困らない
    }
  };
  useEffect(() => {
    setIncludeFixed(null);
    if (!s.isCloud) void loadFixed();
  }, [s.isCloud, s.active]);
  const openFixed = async () => {
    try {
      await api.post('/api/fixed-materials/open', {});
      s.toast('固定素材フォルダを開きました。動画を入れたら「再確認」を押してください', 'ok');
    } catch (e) {
      s.toast(`フォルダを開けませんでした: ${(e as Error).message}`, 'error');
    }
  };

  const runCatalog = async () => {
    if (!effectiveDir) return s.toast('素材フォルダを指定してください', 'error');
    await s.addJob('catalog', {materialsDir: effectiveDir, ...(fixed ? {fixed: includeFixed} : {})});
  };

  const browse = async () => {
    setPicking(true);
    try {
      // 初期位置：いまの素材フォルダ → 前回選んだ場所の親 → （サーバー側の既定）生素材フォルダ
      const r = await api.post<{path: string | null; cancelled: boolean}>('/api/pick-folder', {initial: effectiveDir || readPref(MATERIALS_PARENT_PREF, '', (raw) => raw) || undefined});
      if (r.data.path) {
        setMaterialsDir(r.data.path);
        writePref(MATERIALS_PARENT_PREF, parentDirOf(r.data.path));
      }
    } catch (e) {
      s.toast(`フォルダを選べませんでした: ${(e as Error).message}`, 'error');
    } finally {
      setPicking(false);
    }
  };

  // 最近使った素材フォルダ（既存の案件が読み込んだ場所）。生素材フォルダの外に置いた素材もここから選べる
  const [recent, setRecent] = useState<MaterialsFolders['recent']>([]);
  useEffect(() => {
    if (s.isCloud) return;
    let alive = true;
    api
      .get<MaterialsFolders>('/api/materials-folders')
      .then((r) => alive && setRecent(r.data.recent ?? []))
      .catch(() => {}); // 古いサーバーには無い。一覧が出ないだけで困らない
    return () => {
      alive = false;
    };
    // 読み込みが終わったら取り直す（いま読み込んだフォルダが「最近使ったフォルダ」に入る）
  }, [s.isCloud, !!catalog]);

  // まだ素材を読み込んでいない案件を開いたら、エクスプローラーを自動で開く。
  // 出すのは案件ごとに 1 回だけ（タグ編集で戻ってくるたびに出ると邪魔になる）。
  // 読み込み済み・読み込み中・クラウド版・初回ツアーの最中は出さない
  // 案件一覧がまだ届いていない間は undefined（＝判断できないので開かない）
  const projectHasCatalog = s.projects?.find((p) => p.slug === s.active)?.has.catalog;
  const catalogJobSeen = s.jobs.some((j) => j.type === 'catalog' && j.slug === s.active);
  const catalogSettled = !s.files.catalog.loading && !s.files.catalog.error;
  useEffect(() => {
    if (s.isCloud || !s.active || projectHasCatalog !== false || catalog || !catalogSettled || catalogJobSeen || materialsDir) return;
    if (readPref('reel-studio.tourDone', '', (raw) => raw) !== '1') return;
    const key = `reel-studio.autoPick.${s.active}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      return; // 記憶できない環境では、開くたびに出てしまうので自動では開かない
    }
    void browse();
    // browse は毎回作り直されるので依存に入れない（条件が揃った瞬間に 1 回だけ開く）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.isCloud, s.active, projectHasCatalog, catalog, catalogSettled, catalogJobSeen, materialsDir]);

  const applySlug = async () => {
    if (!clip || !s.active) return;
    if (s.files.catalog.dirty) return s.toast('先に catalog.json を保存してください', 'error');
    try {
      await api.post(`/api/projects/${s.active}/catalog/import`, {clips: [{id: clip.id, slug: slugDraft}], source: 'user'});
      await s.loadFile('catalog');
      s.toast(`slug を変更（ファイルもリネーム）`, 'ok');
    } catch (e) {
      s.toast((e as Error).message, 'error');
    }
  };

  const currentTime = () => Math.round((videoRef.current?.currentTime ?? 0) * 100) / 100;

  // 別のクリップに移ったら slug の下書きは捨てる（前のクリップ名のまま
  // 「リネームして適用」を押せてしまい、別の素材に前の名前が付いていた）
  useEffect(() => {
    setSlugDraft('');
  }, [selected]);

  const shown = useMemo(() => {
    const all = catalog?.clips ?? [];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((c) => {
      if (filter === 'untagged' && (c.tags || c.user.ng)) return false;
      if (filter === 'hook' && !c.user.hook) return false;
      if (filter === 'ng' && !c.user.ng) return false;
      if (filter === 'unused' && ((usage.get(c.src) ?? 0) > 0 || c.user.ng)) return false;
      if (filter === 'mosaic' && !c.mosaic?.applied) return false;
      if (!words.length) return true;
      const hay = [c.id, c.slug, c.original, c.tags?.description ?? '', c.tags?.subject ?? '', c.tags ? KIND_LABEL[c.tags.kind] : '未タグ'].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [catalog, filter, q, usage]);

  const quickTrimTargets = shown.filter((c) => !c.user.ng).length;
  const trimShown = () => {
    if (!catalog) return;
    const result = bulkQuickTrim(catalog, new Set(shown.map((c) => c.id)));
    if (result.changed) {
      history.push(catalog);
      setCatalog(result.catalog);
    }
    const counts = [`${result.changed} 本を0.8秒にトリミング`];
    if (result.unchanged) counts.push(`設定済み ${result.unchanged} 本`);
    if (result.skipped) counts.push(`短い素材・尺やfpsが不明の素材 ${result.skipped} 本を除外`);
    if (result.changed) counts.push('catalog.json を保存してください（Ctrl+S）');
    s.toast(counts.join(' / '), 'ok');
  };

  // 選別モード用キュー：開いた時点の順序を固定し、中身（タグ・判定）は catalog の最新値を都度引く
  const triageClips = useMemo(() => {
    if (!triageIds || !catalog) return null;
    const byId = new Map(catalog.clips.map((c) => [c.id, c]));
    return triageIds.map((id) => byId.get(id)).filter((c): c is Clip => !!c);
  }, [triageIds, catalog]);

  // 選択中のクリップの前後へ（キーボードで 1 本ずつ確認する用）
  const moveSel = (d: number) => {
    if (!shown.length) return;
    const i = shown.findIndex((c) => c.id === selected);
    const n = shown[Math.max(0, Math.min(shown.length - 1, (i < 0 ? 0 : i) + d))];
    setSelected(n.id);
  };

  if (!s.active)
    return (
      <div className="page">
        <EmptyState
          title="案件が開かれていません"
          steps={['Projects で既存の案件を「開く」', '無ければ「新規案件」で作る']}
          action={{label: 'Projects へ', onClick: () => onTab('projects')}}
        />
      </div>
    );

  return (
    <div className="page">
      {s.isCloud && <CloudRenderCard materials />}
      <section className="card" data-tour="materials-folder">
        <h2>素材フォルダ</h2>
        <p className="hint">撮った動画が入っているフォルダを選びます（PC のどこにあっても構いません）。フォルダ直下の動画をすべて読み込み、長さ・解像度を調べて案件フォルダにコピーします（元のフォルダは変更しません）。</p>
        <div className="row">
          {/* フォルダ選択ダイアログは PC 上でしか開けない */}
          {!s.isCloud && (
            <button className="primary" onClick={browse} disabled={picking}>
              {picking ? '選択中…' : '📂 参照…（エクスプローラー）'}
            </button>
          )}
          {(recent.length > 0 || (s.config?.uploadsFolders.length ?? 0) > 0) && (
            <label title="既存の案件が読み込んだフォルダと、生素材フォルダの直下にあるフォルダです。ここに無い場所は「参照…」で選べます">
              よく使うフォルダから選ぶ
              {/* 選ぶための一覧。選んだ結果は下の「選択中」に出すので、ここは常に（選択）へ戻す */}
              <select value="" onChange={(e) => e.target.value && setMaterialsDir(e.target.value)}>
                <option value="">（選択）</option>
                {recent.length > 0 && (
                  <optgroup label="最近使ったフォルダ">
                    {recent.map((m) => (
                      <option key={m.dir} value={m.dir} title={m.dir}>
                        {folderNameOf(m.dir)}（{m.slug.replace(/-reel$/, '')}）
                      </option>
                    ))}
                  </optgroup>
                )}
                {(s.config?.uploadsFolders.length ?? 0) > 0 && (
                  <optgroup label={`生素材フォルダの直下（${uploadsRoot}）`}>
                    {s.config?.uploadsFolders.map((f) => (
                      <option key={f} value={`${uploadsRoot}${sep}${f}`}>
                        {f}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
          <label className="grow">
            パスを直接入力
            <input value={materialsDir} onChange={(e) => setMaterialsDir(e.target.value)} placeholder={catalog?.materialsDir ?? `例: D:${sep}撮影${sep}<店名>`} spellCheck={false} />
          </label>
        </div>
        <div className="folder-pick" title={effectiveDir || undefined}>
          {effectiveDir ? (
            <>
              <span className="dim">選択中</span>
              <b className="folder-name">{folderName}</b>
              <span className="folder-parent">{parentDir ? `（${parentDir} の中）` : ''}</span>
            </>
          ) : (
            <span className="dim">素材フォルダが未選択です。「📂 参照…」で動画の入ったフォルダを選んでください（パスを直接入力しても構いません）</span>
          )}
        </div>
        {fixed && (
          <div className="fixed-materials" title={fixed.dir}>
            <label>
              <input type="checkbox" checked={includeFixed} onChange={(e) => setIncludeFixed(e.target.checked)} />
              固定素材も読み込む
            </label>
            <span className={fixed.videos.length ? '' : 'dim'}>
              {fixed.videos.length ? `${fixed.videos.length} 本（${fixed.videos.slice(0, 3).join('、')}${fixed.videos.length > 3 ? ' ほか' : ''}）` : 'まだ動画がありません'}
            </span>
            <button className="small" onClick={() => void openFixed()}>
              📂 固定素材フォルダを開く
            </button>
            <button className="small" onClick={() => void loadFixed()} title="フォルダの中身を数え直す">
              再確認
            </button>
            <span className="hint" style={{flexBasis: '100%', margin: 0}}>
              ロゴ・店の外観・締めのカットなど、毎回使う動画はこのフォルダ（{fixed.dir}）に入れておくと、カタログ実行のたびに自動で読み込みます。場所は Settings のフォルダで変えられます。
              {catalog && fixedInCatalog > 0 && ` いまの案件に ${fixedInCatalog} 本入っています。`}
              {catalog && fixedInCatalog === 0 && includeFixed && fixed.videos.length > 0 && ' この案件にはまだ入っていません。「カタログ実行」で追加されます。'}
            </span>
          </div>
        )}
        {catalogJob && (
          <p className="hint">
            <b>{catalogJob.status === 'queued' ? '素材の読み込みを待っています…' : '素材を読み込み中…'}</b>
            {catalogJob.progress && catalogJob.progress.total > 0 ? `（${catalogJob.progress.done}/${catalogJob.progress.total}）` : ''}
            終わるとこの下にクリップの一覧が出ます。
          </p>
        )}
        {/* フォルダごとではなく、動画ファイルを選んで取り込む口。「カタログ実行」の前に置く（保存したあと実行が要るため） */}
        <div style={{marginTop: 8}}>
          <UploadMaterials folder={uploadFolder} onFolder={setUploadFolder} />
        </div>
        <div className="row" style={{marginTop: 8}}>
          <button className="primary" onClick={runCatalog} disabled={!effectiveDir}>
            カタログ実行（probe・コピー・プロキシ・サムネ）
          </button>
          <button onClick={() => s.addJob('thumbs')} disabled={!catalog}>
            サムネ再生成
          </button>
          <button onClick={() => s.addJob('proxy')} disabled={!catalog}>
            HEVC/4K プロキシ生成
          </button>
          <button onClick={() => s.addJob('preview-proxy')} disabled={!catalog} title="540x960 の軽量版。Timeline の「軽量」で使う">
            軽量プレビュー生成
          </button>
          <span style={{flex: 1}} />
          <span className="btns">
            <button onClick={undo} disabled={!history.canUndo} title="直前の編集を取り消す（Ctrl+Z）">
              ↶
            </button>
            <button onClick={redo} disabled={!history.canRedo} title="やり直す（Ctrl+Y）">
              ↷
            </button>
          </span>
          <button onClick={() => s.loadFile('catalog')} title="ディスクから読み直す（未保存の変更は捨てます）">
            読み直す
          </button>
          <button className="primary" onClick={() => s.saveFile('catalog')} disabled={!s.files.catalog.dirty} title="編集した内容を書き込む（Ctrl+S）">
            catalog.json を保存{s.files.catalog.dirty ? ' *' : ''}
          </button>
          {s.files.catalog.external && (
            <button className="warn" onClick={() => s.saveFile('catalog', true)}>
              外部変更を上書き
            </button>
          )}
        </div>
        {catalog && (
          <p className="hint">
            {catalog.clips.length} 本 / 主力 {catalog.dominantFps}fps / 素材: {catalog.materialsDir}
            {untagged > 0 && (
              <>
                {' '}
                / <b style={{color: 'var(--warn)'}}>未タグ {untagged} 本</b>
              </>
            )}
          </p>
        )}
        {catalog && (
          <div className="row" style={{marginTop: 4}}>
            <button className="primary" onClick={() => s.addJob('ai-tag', {model: aiModel})} disabled={aiBusy || staleTag || untagged === 0} title={staleTag ? RESTART_HINT : '裏で Claude を起動し、サムネイルを 1 枚ずつ見て kind / 画角 / 被写体などを書き込みます'}>
              {aiBusy ? 'AI が作業中…' : `AI にタグ付けしてもらう（未タグ ${untagged} 本）`}
            </button>
            <button onClick={() => s.addJob('ai-tag', {model: aiModel, force: true})} disabled={aiBusy || staleTag} title={staleTag ? RESTART_HINT : 'タグ済みも含めて全部付け直す（lock・NG のクリップは除く）'}>
              全部付け直す
            </button>
            <AiModelSelect value={aiModel} onChange={setAiModel} />
            <span className="hint">API 課金が発生します。実測で 3 本 / sonnet が約 $0.33 でした。手で付けたい場合は下のフォームからどうぞ</span>
          </div>
        )}
        {aiJob && <AiJobStatus job={aiJob} onCancel={(id) => void s.cancelJob(id)} compact />}
      </section>

      {!catalog && (
        <EmptyState
          title="まだ素材を読み込んでいません"
          steps={['上の「📂 参照…」で動画の入ったフォルダを選ぶ（PC のどこにあっても構いません）','「カタログ実行」を押す（動画の本数によっては数分かかります）', '読み込めたら 1 本ずつタグを付ける（Claude に頼めます）']}
          hint="タグ＝「何が映っているか」の記録です。これを元に Brief でカット構成が自動で組まれ、台本からの組み立てや Timeline の素材ビンでも使われます。"
        />
      )}

      {catalog && <MosaicCard clips={catalog.clips} shown={shown} form={mosaicForm} setForm={setMosaicForm} onSettings={() => onTab('settings')} />}

      {catalog && (
        <div className="materials">
          <section className="card">
            <div className="row" style={{alignItems: 'center'}}>
              <h2 style={{margin: 0}}>クリップ（{shown.length === catalog.clips.length ? catalog.clips.length : `${shown.length} / ${catalog.clips.length}`}）</h2>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="検索（id・内容・種別）" spellCheck={false} style={{width: 180}} />
              <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
                <option value="all">すべて</option>
                <option value="untagged">未タグ</option>
                <option value="hook">★フック候補</option>
                <option value="unused">タイムライン未使用</option>
                <option value="ng">NG</option>
                <option value="mosaic">顔モザイク済み</option>
              </select>
              <span style={{flex: 1}} />
              <button className="small" onClick={() => setTriageIds(shown.map((c) => c.id))} disabled={!shown.length} title="今の絞り込み結果を 1 本ずつ大きく見て、必要／不要をすばやく判定します">
                🔍 選別モードで判定 →
              </button>
              <button className="small primary" onClick={() => onTab('timeline')} title="素材を並べて尺・テロップ・ナレーションを整える">
                Timeline で並べる →
              </button>
            </div>
            <div className="row" style={{marginTop: 8}}>
              <button onClick={trimShown} disabled={!quickTrimTargets} title="表示中のNG以外の素材に適用。指定済みの開始位置（未指定なら先頭）から0.8秒を見せ場にします。Ctrl+Zでまとめて戻せます">
                表示中の素材を0.8秒に一括トリミング（{quickTrimTargets} 本）
              </button>
              <span className="hint">開始位置を引き継ぎ、未指定なら先頭から。NG・0.8秒未満は除外。素材のfpsに合わせて丸めます。</span>
            </div>
            <p className="hint">
              クリックすると右側で編集できます（← → で前後のクリップ）。寄り・位置・使える区間は選別モードと同じように直せます。★＝つかみに使いたい画、NG＝使わない画。直したら <b>catalog.json を保存</b>（Ctrl+S）。取り消しは Ctrl+Z。並べるのは Timeline 画面の素材ビンから。
            </p>
            {/* クラウドでは軽量プレビューが無いと映像が再生できない（選別モード・クリップ確認の両方） */}
            <OpenOnPc />
            <PreviewReady />
            <div
              className="clip-grid"
              data-tour="clip-grid"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') (e.preventDefault(), moveSel(-1));
                if (e.key === 'ArrowRight') (e.preventDefault(), moveSel(1));
              }}
            >
              {shown.map((c) => {
                const used = usage.get(c.src) ?? 0;
                return (
                  <div key={c.id} className={`clip-card${c.id === selected ? ' selected' : ''}${c.user.ng ? ' ng' : ''}`} onClick={() => setSelected(c.id)}>
                    {c.thumbs.sheet && s.mediaBase ? <img src={`${s.mediaBase}/studio/${c.thumbs.sheet}${mediaVersion(c)}`} style={{filter: colorFilter(c.color)}} alt={c.slug} loading="lazy" draggable={false} /> : <div style={{height: 90}} />}
                    <div className="meta">
                      <span>
                        <b>{c.id}</b> {c.probe.durationSec.toFixed(1)}s
                      </span>
                      <span>{c.probe.codec === 'hevc' ? 'HEVC' : ''}</span>
                    </div>
                    <div className="desc">{c.tags?.description ?? c.slug}</div>
                    <div className="badges">
                      {c.user.hook && <span className="badge hook">★hook</span>}
                      {c.user.ng && <span className="badge ng">NG</span>}
                      {c.tags?.signage && <span className="badge sign">看板</span>}
                      {c.tags ? (
                        <span className="badge">
                          {KIND_LABEL[c.tags.kind]}/{c.tags.angle}
                        </span>
                      ) : (
                        <span className="badge untagged">未タグ</span>
                      )}
                      {c.user.lock && <span className="badge">lock</span>}
                      {!isDefaultColor(c.color) && <span className="badge">色調整</span>}
                      {c.mosaic?.applied && <span className="badge mosaic">モザイク</span>}
                      {c.mosaic && !c.mosaic.applied && <span className="badge">顔なし</span>}
                      {used > 0 && <span className="badge used">使用中{used > 1 ? ` ×${used}` : ''}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 狭い画面では、選んだ瞬間に手元（画面下）へせり上がるシートになる。
              一覧の下の方を見ているときに、いちいち上へ戻らなくて済むようにするため */}
          <section className={`card detail${clip ? ' open' : ''}`}>
            {!clip ? (
              <p className="hint">クリップを選択</p>
            ) : (
              <>
                <div className="detail-bar">
                  <b>{clip.id}</b>
                  <span className="hint detail-bar-desc">{clip.tags?.description ?? clip.slug}</span>
                  <span style={{flex: 1}} />
                  <button className="small" onClick={() => setSelected(null)} aria-label="閉じる">
                    閉じる
                  </button>
                </div>
                <h2>
                  {clip.id} {clip.original} → {clip.src.replace('uploads/', '')}
                </h2>
                {/* 切り出し（寄り・位置）と使える区間。選別モードと同じ部品 */}
                <ClipEditor clip={clip} mediaBase={s.mediaBase} onUpdate={updateClip} videoRef={videoRef} big={bigStage} onBig={setBigStage} defaultLoop={false} />
                <div className="strip">
                  {clip.thumbs.strip.map((p, i) => (
                    <img
                      key={p}
                      src={`${s.mediaBase}/studio/${p}${mediaVersion(clip)}`}
                      style={{filter: colorFilter(clip.color)}}
                      alt=""
                      title={`${i}s`}
                      onClick={() => {
                        if (videoRef.current) videoRef.current.currentTime = clip.probe.durationSec < 3 ? i * 0.5 : i;
                      }}
                    />
                  ))}
                </div>
                <div className="hint">
                  {clip.probe.codec} {clip.probe.width}x{clip.probe.height}
                  {clip.probe.rotation ? ` rot${clip.probe.rotation}` : ''} {clip.probe.fps}fps {clip.probe.durationSec}s {clip.probe.hasAudio ? '音声あり' : '無音'}
                  {(usage.get(clip.src) ?? 0) > 0 ? ` / タイムラインで ${usage.get(clip.src)} 回使用中` : ''}
                </div>

                <h3>ユーザー判断</h3>
                <div className="row">
                  <label>
                    <span>★ フック候補</span>
                    <input type="checkbox" checked={clip.user.hook} onChange={(e) => setUser(clip.id, {hook: e.target.checked})} />
                  </label>
                  <label>
                    <span>NG（使わない）</span>
                    <input type="checkbox" checked={clip.user.ng} onChange={(e) => setUser(clip.id, {ng: e.target.checked})} />
                  </label>
                  <label>
                    <span>lock（Claude が上書きしない）</span>
                    <input type="checkbox" checked={clip.user.lock} onChange={(e) => setUser(clip.id, {lock: e.target.checked})} />
                  </label>
                  <label>
                    並び順ヒント
                    <input type="number" value={clip.user.orderHint ?? ''} onChange={(e) => setUser(clip.id, {orderHint: e.target.value === '' ? null : Number(e.target.value)})} />
                  </label>
                  <label className="grow">
                    メモ
                    <input value={clip.user.note ?? ''} onChange={(e) => updateClip(clip.id, (c) => ({...c, user: {...c.user, note: e.target.value}}), `note:${clip.id}`)} />
                  </label>
                </div>

                <MosaicClipSection
                  clip={clip}
                  form={mosaicForm}
                  onSeek={(sec) => {
                    if (!videoRef.current) return;
                    videoRef.current.currentTime = sec;
                    void videoRef.current.play().catch(() => {});
                  }}
                />

                <h3>
                  タグ{' '}
                  {clip.tags ? (
                    <span className="hint">
                      （{clip.tags.source} / {localDate(clip.tags.taggedAt)}）
                    </span>
                  ) : (
                    <button className="small" onClick={() => setTags(clip.id, {})}>
                      タグを付ける
                    </button>
                  )}
                </h3>
                {clip.tags && (
                  <div className="form">
                    <label>
                      種別
                      <select value={clip.tags.kind} onChange={(e) => setTags(clip.id, {kind: e.target.value as ClipKind, signage: e.target.value === 'signage' ? true : clip.tags!.signage})}>
                        {KINDS.map((k) => (
                          <option key={k} value={k}>
                            {k}（{KIND_LABEL[k]}）
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      画角
                      <select value={clip.tags.angle} onChange={(e) => setTags(clip.id, {angle: e.target.value as ClipTags['angle']})}>
                        <option value="wide">wide（引き）</option>
                        <option value="mid">mid</option>
                        <option value="close">close（寄り）</option>
                      </select>
                    </label>
                    <label>
                      <span>店名・ロゴ・看板が読める（F7 で終盤に温存）</span>
                      <input type="checkbox" checked={clip.tags.signage} onChange={(e) => setTags(clip.id, {signage: e.target.checked, signageSize: e.target.checked ? (clip.tags!.signageSize === 'none' ? 'small' : clip.tags!.signageSize) : 'none'})} />
                    </label>
                    <label>
                      看板の大きさ
                      <select value={clip.tags.signageSize} onChange={(e) => setTags(clip.id, {signageSize: e.target.value as ClipTags['signageSize']})}>
                        <option value="none">none</option>
                        <option value="small">small</option>
                        <option value="large">large</option>
                      </select>
                    </label>
                    <label>
                      シズル度 1-5
                      <input type="number" min={1} max={5} value={clip.tags.sizzleScore} onChange={(e) => setTags(clip.id, {sizzleScore: Number(e.target.value)})} />
                    </label>
                    <label>
                      画質 1-5
                      <input type="number" min={1} max={5} value={clip.tags.quality} onChange={(e) => setTags(clip.id, {quality: Number(e.target.value)})} />
                    </label>
                    <label>
                      動き
                      <select value={clip.tags.motion} onChange={(e) => setTags(clip.id, {motion: e.target.value as ClipTags['motion']})}>
                        <option value="static">static</option>
                        <option value="pan">pan</option>
                        <option value="handheld">handheld</option>
                        <option value="action">action</option>
                      </select>
                    </label>
                    <label>
                      <span>会話・語りがある（保護クリップ）</span>
                      <input type="checkbox" checked={clip.tags.hasSpeech} onChange={(e) => setTags(clip.id, {hasSpeech: e.target.checked})} />
                    </label>
                    <label>
                      被写体
                      <input value={clip.tags.subject} onChange={(e) => setTags(clip.id, {subject: e.target.value}, `subject:${clip.id}`)} />
                    </label>
                    <label className="full">
                      内容（カタログの「内容」列）
                      <input value={clip.tags.description} onChange={(e) => setTags(clip.id, {description: e.target.value}, `desc:${clip.id}`)} />
                    </label>
                  </div>
                )}

                <h3>使える区間（usableRanges）の一覧</h3>
                {/* 帯を掴んで決めるのは上の編集欄。ここは数値での微調整と、2 つ目以降の区間を足す場所 */}
                <div className="ranges">
                  {clip.usableRanges.map((r, i) => (
                    <div className="range" key={i}>
                      <label className="range-num">
                        IN 秒
                        <input type="number" step={0.05} value={r.inSec} onChange={(e) => updateClip(clip.id, (c) => ({...c, usableRanges: c.usableRanges.map((x, k) => (k === i ? {...x, inSec: Number(e.target.value)} : x))}), `range-in:${clip.id}:${i}`)} />
                      </label>
                      <button className="small" onClick={() => updateClip(clip.id, (c) => ({...c, usableRanges: c.usableRanges.map((x, k) => (k === i ? {...x, inSec: currentTime()} : x))}))}>
                        IN=再生位置
                      </button>
                      <label className="range-num">
                        OUT 秒
                        <input type="number" step={0.05} value={r.outSec} onChange={(e) => updateClip(clip.id, (c) => ({...c, usableRanges: c.usableRanges.map((x, k) => (k === i ? {...x, outSec: Number(e.target.value)} : x))}), `range-out:${clip.id}:${i}`)} />
                      </label>
                      <button className="small" onClick={() => updateClip(clip.id, (c) => ({...c, usableRanges: c.usableRanges.map((x, k) => (k === i ? {...x, outSec: currentTime()} : x))}))}>
                        OUT=再生位置
                      </button>
                      <select className="range-label" value={r.label} onChange={(e) => updateClip(clip.id, (c) => ({...c, usableRanges: c.usableRanges.map((x, k) => (k === i ? {...x, label: e.target.value as typeof x.label} : x))}))} aria-label="区間の扱い">
                        <option value="best">best（見せ場）</option>
                        <option value="ok">ok</option>
                        <option value="motion-full">motion-full（一連動作）</option>
                        <option value="avoid">avoid（使わない）</option>
                      </select>
                      <input className="range-note" placeholder="メモ" value={r.note ?? ''} onChange={(e) => updateClip(clip.id, (c) => ({...c, usableRanges: c.usableRanges.map((x, k) => (k === i ? {...x, note: e.target.value} : x))}), `range-note:${clip.id}:${i}`)} />
                      <button className="small danger" onClick={() => updateClip(clip.id, (c) => ({...c, usableRanges: c.usableRanges.filter((_, k) => k !== i)}))} aria-label="この区間を削除">
                        ×
                      </button>
                    </div>
                  ))}
                  <button className="small" onClick={() => updateClip(clip.id, (c) => ({...c, usableRanges: [...c.usableRanges, {inSec: currentTime(), outSec: Math.min(c.probe.durationSec, currentTime() + 1.5), label: 'best'}]}))}>
                    + 区間を追加（再生位置から 1.5 秒）
                  </button>
                  <div className="hint">無指定なら全尺（2.5 秒以上のクリップは頭尾 0.2 秒を避ける）から使う。best を付けておくと Timeline に落としたときその区間が採用される</div>
                </div>

                <h3>ファイル名（slug）</h3>
                <div className="row">
                  <input className="grow" value={slugDraft || clip.slug} onChange={(e) => setSlugDraft(e.target.value)} placeholder={clip.slug} spellCheck={false} aria-label="ファイル名（slug）" />
                  <button className="small" onClick={applySlug} disabled={!slugDraft || slugDraft === clip.slug}>
                    リネームして適用
                  </button>
                  <span className="hint">英数字・ハイフン。案件フォルダにコピーした動画ファイルも一緒にリネームされる（元の素材フォルダは変わりません。catalog 保存後に実行）</span>
                </div>

                {/* 狭い画面用。よく押すものだけをシートの下端に固定して、中をスクロールしなくても届くようにする */}
                <div className="detail-actions">
                  <button className={clip.user.ng ? 'danger' : ''} onClick={() => setUser(clip.id, {ng: !clip.user.ng})}>
                    {clip.user.ng ? 'NG 解除' : '✕ NG'}
                  </button>
                  <button className={clip.user.hook ? 'primary' : ''} onClick={() => setUser(clip.id, {hook: !clip.user.hook})}>
                    ★ フック候補
                  </button>
                  <button onClick={undo} disabled={!history.canUndo}>
                    ↶ 元に戻す
                  </button>
                  <button className="primary" onClick={() => void s.saveFile('catalog')} disabled={!s.files.catalog.dirty}>
                    保存{s.files.catalog.dirty ? ' *' : ''}
                  </button>
                  <button onClick={() => moveSel(1)} disabled={shown.findIndex((c) => c.id === clip.id) >= shown.length - 1}>
                    次へ →
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {triageClips && (
        <TriageMode
          clips={triageClips}
          mediaBase={s.mediaBase}
          onDecide={(id, patch) => setUser(id, patch)}
          onUpdate={updateClip}
          onUndo={undo}
          canUndo={history.canUndo}
          onClose={() => setTriageIds(null)}
        />
      )}
    </div>
  );
};
