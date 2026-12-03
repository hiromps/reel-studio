// 構成ナレッジ（過去の完成動画から集計した並び順・定型文・固定設定）を読む口。作り直しは knowledge-build ジョブ。
import {Router} from 'express';
import {listKnowledge, readKnowledge} from '../../core/knowledge';
import {knowledgeSummary} from '../../shared/knowledge';

export const knowledgeRouter = Router();

knowledgeRouter.get('/', (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-cache');
    res.json({entries: listKnowledge().map(knowledgeSummary)});
  } catch (e) {
    res.status(500).json({error: (e as Error).message});
  }
});

knowledgeRouter.get('/:id', (req, res) => {
  try {
    const k = readKnowledge(String(req.params.id).toLowerCase());
    if (!k) return res.status(404).json({error: '構成ナレッジがありません: ' + req.params.id});
    res.setHeader('Cache-Control', 'no-cache');
    res.json(k);
  } catch (e) {
    res.status(400).json({error: (e as Error).message});
  }
});
