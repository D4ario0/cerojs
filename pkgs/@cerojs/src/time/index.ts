/**
 * The `Temporal` polyfill by Adam Shaw, repackaged as `cerojs/time`.
 *
 * This module is not a date and time API of cerojs. It uses `Temporal`, the new standard JavaScript API for dates and
 * times. cerojs includes the polyfill unchanged and adds no methods.
 *
 * If your runtime has `Temporal`, the import gives you the native `Temporal`. The polyfill code still adds about
 * 23 KB (minified and gzipped) to your bundle, so skip the import where possible:
 *
 * | Your code runs on | Import it? |
 * | --- | --- |
 * | Node 26 or later, Bun 1.5, Deno 2.9 | No, the runtime includes `Temporal` |
 * | Node 22 or 24 | Yes |
 * | Workers | No, set a compatibility date of `2026-12-01` or later, or add the `temporal` flag |
 * | Browsers | Yes, Safari added `Temporal` in 27.3, and many people will use older versions for years |
 * | A library | Yes, because your users choose the runtime |
 *
 * Without the import, use the global `Temporal`, and the rest of your code stays the same. For the types of the
 * global, add `"ESNext"` to `lib` in your `tsconfig.json`. You can also keep the import and leave out the polyfill:
 * add `"temporal"` to the `conditions` of your bundler. A Workers bundle never includes the polyfill. There, the
 * import throws a `TypeError` if you have not set the compatibility date or the flag.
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
 * The `Temporal` code comes from [temporal-polyfill](https://github.com/fullcalendar/temporal-polyfill), by
 * Adam Shaw. Read the full API on
 * [MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal).
 * @module
 */

export { Temporal } from "../../../_internal/src/temporal-polyfill/temporal-polyfill/full/index.js";
