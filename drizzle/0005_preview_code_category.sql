-- 前瞻兑换码拆成独立类别 preview_code（与 hidden_deal 并列）。
-- category 是 TEXT 列、无约束，不需要改表结构；把已经收录、还挂在
-- hidden_deal/game 下的前瞻直播码卡片迁到新类别。判定与服务端
-- normalizePreviewCategory 一致：卡片名同时带「前瞻+兑换码」、
-- 「livestream/special program+code」或「生放送+コード」。
UPDATE deals
SET category = 'preview_code'
WHERE category IN ('hidden_deal', 'game')
  AND (
    (name LIKE '%前瞻%' AND (name LIKE '%兑换码%' OR name LIKE '%兑换%'))
    OR (
      (lower(name) LIKE '%livestream%' OR lower(name) LIKE '%special program%')
      AND lower(name) LIKE '%code%'
    )
    OR (name LIKE '%生放送%' AND name LIKE '%コード%')
  );
