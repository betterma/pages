'use strict';

/**
 * 葫芦宝晚间年龄推送（仅定时触发，无 HTTP）
 * Handler: index.handler
 * 必须整包上传本目录全部 .js
 */
const babyEvening = require('./baby-evening');

function resolveMain(mod) {
  if (!mod) return null;
  if (typeof mod.main === 'function') return mod.main;
  if (typeof mod.handler === 'function') return mod.handler;
  if (typeof mod === 'function') return mod;
  return null;
}

exports.handler = async (event, context) => {
  console.log(
    'baby-evening invoke',
    JSON.stringify({
      keys: event && typeof event === 'object' ? Object.keys(event) : [],
      requestId: context && context.requestId,
      remainingTime:
        context && typeof context.getRemainingTimeInMillis === 'function'
          ? context.getRemainingTimeInMillis()
          : null,
    }),
  );
  const run = resolveMain(babyEvening);
  if (typeof run !== 'function') {
    const keys =
      babyEvening && typeof babyEvening === 'object'
        ? Object.keys(babyEvening)
        : [];
    throw new TypeError(
      `baby-evening.main is not a function. 请整包上传 cloud-function-baby-evening。exports=[${keys.join(',')}]`,
    );
  }
  return run(event, context);
};
