const fixed = Date.parse(process.env.SCREENS_CLOCK_AT ?? "");
const mode = process.env.SCREENS_CLOCK_MODE;
if (!Number.isNaN(fixed) && (mode === "frozen" || mode === "shifted")) {
  const RealDate = Date;
  const realNow = RealDate.now;
  const origin = Number(process.env.SCREENS_CLOCK_ORIGIN);
  const now = mode === "frozen" ? () => fixed : () => fixed + (realNow() - origin);
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget),
    apply: () => new RealDate(now()).toString(),
    get: (target, key, receiver) => (key === "now" ? now : Reflect.get(target, key, receiver)),
  });
}
if (process.env.SCREENS_OFFLINE === "1" && typeof globalThis.fetch === "function") {
  const realFetch = globalThis.fetch;
  const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (LOCAL.has(url.hostname)) return realFetch(input, init);
    return Promise.reject(new TypeError("fetch failed", { cause: new Error(`offline: ${url.host}`) }));
  };
}
