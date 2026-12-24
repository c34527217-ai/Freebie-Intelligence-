-- 补迁 0005 漏掉的前瞻兑换码：不少卡片名不写「前瞻」，只写
-- 「绝区零 3.4 兑换码」「《原神》兑换码 TsaritsasCallToArms」，
-- 但来源是 special-program-codes / livestream-codes 页面，或本身就是
-- 五款前瞻游戏（原神/星穹铁道/绝区零/鸣潮/崩坏3）的兑换码卡。
-- 判定与服务端 normalizePreviewCategory 一致；非这五款游戏的兑换码
-- （如星布谷地公测码）仍留在 hidden_deal。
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
    OR (
      (
        name LIKE '%原神%' OR name LIKE '%星穹铁道%' OR name LIKE '%绝区零%'
        OR name LIKE '%鸣潮%' OR name LIKE '%崩坏3%' OR name LIKE '%崩坏三%'
        OR lower(name) LIKE '%genshin%' OR lower(name) LIKE '%honkai%'
        OR lower(name) LIKE '%zenless%' OR lower(name) LIKE '%wuthering%'
        OR name LIKE '%スターレイル%' OR name LIKE '%ゼンレス%'
        OR name LIKE '%鳴潮%' OR name LIKE '%崩壊%'
      )
      AND (
        name LIKE '%兑换码%' OR name LIKE '%交換コード%' OR name LIKE '%コード%'
        OR lower(name) LIKE '%redeem%' OR lower(name) LIKE '%livestream%'
        OR lower(name) LIKE '% code%'
      )
    )
    OR lower(source_url) LIKE '%special-program%'
    OR lower(source_url) LIKE '%special_program%'
    OR lower(source_url) LIKE '%livestream%code%'
  );
