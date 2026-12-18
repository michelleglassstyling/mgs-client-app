// The private address Zapier posts Kajabi purchases to. The last part of the address is a secret
// made from SESSION_SECRET, so only Michelle's Zap knows it. Settings shows the full address.
const crypto = require('crypto');
const express = require('express');
const { hookToken } = require('./auth');
const kajabi = require('./kajabi');

const router = express.Router();
router.use(express.json({ limit: '50kb' }));

router.post('/kajabi/:token', async (req, res) => {
  const got = Buffer.from(String(req.params.token || ''));
  const want = Buffer.from(hookToken());
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return res.status(404).json({ ok: false });
  try {
    const out = await kajabi.handle(req.body);
    res.status(out.ok ? 200 : 400).json(out);
  } catch (err) {
    console.error(`Kajabi purchase failed: ${err.message}`);
    res.status(500).json({ ok: false, result: 'Something went wrong. Zapier will show this run as an error.' });
  }
});

module.exports = router;
