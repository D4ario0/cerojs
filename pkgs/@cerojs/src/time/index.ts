/**
 * The `Temporal` polyfill by Adam Shaw, repackaged so you can import it from cerojs.
 *
 * We did not write a time module. We are excited about `Temporal`, the new API for dates and times in JavaScript,
 * and we would rather use it than invent our own. So we took a polyfill and put it in cerojs as it is, with no
 * methods of ours on top.
 *
 * If your runtime already has `Temporal`, the import gives you that one. The polyfill still adds about 23 KB to
 * your bundle, minified and gzipped, so skip the import where you can:
 *
 * | Your code runs on | Import it? |
 * | --- | --- |
 * | Node 26 or later, Bun 1.5, Deno 2.9 | No, `Temporal` is built in |
 * | Node 22 or 24 | Yes |
 * | Workers | No, set a compatibility date of `2026-12-01` or later, or add the `temporal` flag |
 * | Browsers | Yes, Safari got it in 27.3 and many people will stay on older versions for years |
 * | A library | Yes, since your users choose the runtime |
 *
 * Without the import, `Temporal` is a global and your code stays the same. For its types, add `"ESNext"` to the
 * `lib` of your `tsconfig.json`. You can also keep the import and leave the polyfill out, by adding `"temporal"` to
 * the `conditions` of your bundler. On Workers we always leave it out, and the import fails if you have not set
 * the compatibility date or the flag.
 *
 * @example
 * ```ts
 * import { Temporal } from "cerojs/time";
 *
 * // What time is it in Tokyo?
 * Temporal.Now.zonedDateTimeISO("Asia/Tokyo").toPlainTime();
 *
 * // A flight leaves Tokyo at 17:00 and takes 12 and a half hours. When does it land in Mexico City?
 * const departure = Temporal.ZonedDateTime.from("2026-03-10T17:00[Asia/Tokyo]");
 * const arrival = departure.add({ hours: 12, minutes: 30 }).withTimeZone("America/Mexico_City");
 * arrival.toString(); // "2026-03-10T14:30:00-06:00[America/Mexico_City]"
 *
 * // How long is the trip, from one local time to the other?
 * departure.until(arrival).toString(); // "PT12H30M"
 * departure.until(arrival).total("minutes"); // 750
 *
 * // Check in opens 24 hours before, and the traveler is still in Mexico City
 * const checkIn = departure.subtract({ hours: 24 }).withTimeZone("America/Mexico_City");
 * checkIn.toPlainDateTime().toString(); // "2026-03-09T02:00:00"
 *
 * // When does the day of the arrival start in Mexico City, in UTC?
 * arrival.startOfDay().toInstant().toString(); // "2026-03-10T06:00:00Z"
 *
 * // How many days from the arrival to the end of the month?
 * const landed = arrival.toPlainDate();
 * landed.until(landed.with({ day: landed.daysInMonth })).days; // 21
 * ```
 *
 * The `Temporal` code is taken from [temporal-polyfill](https://github.com/fullcalendar/temporal-polyfill), by
 * Adam Shaw. Read the full API on [MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal).
 * @module
 */

export { Temporal } from "../../../_internal/src/temporal-polyfill/temporal-polyfill/full/index.js";
