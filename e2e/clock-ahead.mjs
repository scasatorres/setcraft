// Preloaded in one API server: its clock runs 11 minutes ahead, to expire a login.
const RealDate = Date
const ahead = 11 * 60 * 1000
globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length) super(...args)
    else super(RealDate.now() + ahead)
  }
  static now() {
    return RealDate.now() + ahead
  }
}
