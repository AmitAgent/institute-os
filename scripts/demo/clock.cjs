/**
 * Demo clock: shifts `Date` by DEMO_CLOCK_SHIFT_MS so the app believes it is August 2026. Loaded with
 * `node --require`, only by scripts/demo. The demo database shifts its own now() the same way (scripts/demo/db.ts).
 */
const RealDate = globalThis.__RealDate ?? Date;
globalThis.__RealDate = RealDate;
const state = (globalThis.__demoClock ??= {
  shift: Number(process.env.DEMO_CLOCK_SHIFT_MS ?? 0),
  realNow: () => RealDate.now(),
});
class DemoDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(RealDate.now() + state.shift);
    else super(...args);
  }
  static now() {
    return RealDate.now() + state.shift;
  }
  static [Symbol.hasInstance](value) {
    return value instanceof RealDate;
  }
}
// Next.js copies only a class's own functions when it wraps Date, so these must be its own.
DemoDate.UTC = RealDate.UTC;
DemoDate.parse = RealDate.parse;
globalThis.Date = DemoDate;
