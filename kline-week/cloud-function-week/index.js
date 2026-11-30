'use strict';

/**
 * 自然周自动盯 — 华为云 FunctionGraph 事件函数
 * Handler: index.handler
 * 定时触发器建议 5 分钟
 * 只读现货 watch-nails 作宇宙；写 kline-week/ 下 JSON；不写其它 watch-*
 */
const { runWeekAutoPin } = require('./auto-pin');

let pruneStaleWeekAutoPinNails = async () => ({
  skipped: true,
  reason: 'module-missing',
  removed: [],
});
try {
  pruneStaleWeekAutoPinNails =
    require('./prune-stale-week-auto-pin-nails').pruneStaleWeekAutoPinNails;
} catch (_) {
  console.warn(
    'prune-stale-week-auto-pin-nails module missing — 请整包上传 cloud-function-week',
  );
}

exports.handler = async (event, context) => {
  const now = Date.now();
  console.log(
    'week-timer invoke',
    JSON.stringify({
      keys: event && typeof event === 'object' ? Object.keys(event) : [],
      requestId: context && context.requestId,
    }),
  );

  const result = await runWeekAutoPin({ now });
  console.log('week-auto-pin', JSON.stringify(result));

  let staleNailPrune = { skipped: true, reason: 'not-run', removed: [] };
  try {
    staleNailPrune = await pruneStaleWeekAutoPinNails({ now });
    console.log('week-prune-stale', JSON.stringify(staleNailPrune));
  } catch (error) {
    staleNailPrune = {
      skipped: true,
      reason: 'failed',
      removed: [],
      error: error && error.message ? error.message : String(error),
    };
    console.warn('week-prune-stale failed', staleNailPrune.error);
  }

  return { ...result, staleNailPrune };
};
