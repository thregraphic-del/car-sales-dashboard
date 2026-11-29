// /api/curated — the owner's suggested videos (everyone reads them); /api/curated/share — a learner shares one for the owner to publish.
import { Router } from 'express';
import { wrap } from '../http.js';
import * as curated from '../data/curated.js';

const router = Router();
router.get('/', wrap(async () => curated.publishedList()));
router.post('/share', wrap(async (req) => curated.share(req.userId, req.body?.url, req.body?.category)));
export default router;
