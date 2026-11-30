package com.maharanitraders.core.designsystem

/**
 * Two small formatters that stop the app from showing machine text to a shopkeeper.
 *
 * WHY THESE EXIST
 * A rendered capture of the order list read "1 item(s)" and
 * "Placed (UTC): 2026-10-08T10:00:00Z". Neither is wrong, exactly — and both make
 * the app look unfinished, which is the whole failure mode this redesign is meant
 * to remove. `countLabel` fixes the parenthesised plural, and `humanTimestamp`
 * renders the ISO-8601 UTC stamps the API sends as "8 Oct 2026, 10:00 UTC".
 *
 * `humanTimestamp` is a parser, not a date library: the app supports API 24, where
 * `java.time` needs desugaring the build does not enable, and every timestamp the
 * server sends is the same fixed `YYYY-MM-DDTHH:MM:SS…Z` shape. An unparseable
 * string is returned unchanged rather than blanked — showing the raw value is
 * worse-looking but truthful, while an empty string hides that a date exists.
 */
fun countLabel(count: Int, singular: String, plural: String = singular + "s"): String =
  "$count " + if (count == 1) singular else plural

private val MONTHS = listOf(
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)

fun humanTimestamp(iso: String?): String {
  val raw = iso?.trim().orEmpty()
  if (raw.length < 16) return raw
  val year = raw.substring(0, 4).toIntOrNull()
  val month = raw.substring(5, 7).toIntOrNull()
  val day = raw.substring(8, 10).toIntOrNull()
  if (year == null || month == null || day == null) return raw
  if (month !in 1..12) return raw
  if (raw[4] != '-' || raw[7] != '-' || (raw[10] != 'T' && raw[10] != ' ')) return raw
  val hour = raw.substring(11, 13)
  val minute = raw.substring(14, 16)
  if (hour.toIntOrNull() == null || minute.toIntOrNull() == null) return raw
  return "$day ${MONTHS[month - 1]} $year, $hour:$minute UTC"
}
