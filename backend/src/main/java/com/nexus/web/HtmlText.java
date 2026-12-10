package com.nexus.web;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Turns an HTML page into its title and readable text (no scripts, menus, headers or footers). */
public final class HtmlText {

    public record Extracted(String title, String text) {
    }

    private static final Pattern DROP = Pattern.compile(
            "(?is)<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|template|button|select)\\b[^>]*>.*?</\\1\\s*>");
    private static final Pattern COMMENT = Pattern.compile("(?s)<!--.*?-->");
    private static final Pattern TITLE = Pattern.compile("(?is)<title[^>]*>(.*?)</title>");
    private static final Pattern OG_TITLE = Pattern.compile("(?is)<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']");
    private static final Pattern MAIN = Pattern.compile("(?is)<(article|main)\\b[^>]*>(.*)</\\1\\s*>");
    private static final Pattern BLOCK = Pattern.compile("(?i)</?(p|div|br|li|ul|ol|h[1-6]|tr|table|section|article|blockquote|pre|dd|dt)\\b[^>]*>");
    private static final Pattern CELL = Pattern.compile("(?i)</?(td|th)\\b[^>]*>");
    private static final Pattern TAG = Pattern.compile("(?s)<[^>]+>");
    private static final Pattern NUM_ENTITY = Pattern.compile("&#(x?)([0-9a-fA-F]{1,6});");
    private static final Map<String, String> ENTITIES = Map.ofEntries(
            Map.entry("&nbsp;", " "), Map.entry("&amp;", "&"), Map.entry("&lt;", "<"), Map.entry("&gt;", ">"),
            Map.entry("&quot;", "\""), Map.entry("&#39;", "'"), Map.entry("&apos;", "'"), Map.entry("&ndash;", "–"),
            Map.entry("&mdash;", "—"), Map.entry("&hellip;", "…"), Map.entry("&rsquo;", "’"), Map.entry("&lsquo;", "‘"),
            Map.entry("&rdquo;", "”"), Map.entry("&ldquo;", "“"), Map.entry("&copy;", "©"), Map.entry("&reg;", "®"),
            Map.entry("&deg;", "°"), Map.entry("&times;", "×"), Map.entry("&middot;", "·"), Map.entry("&bull;", "•"));

    private HtmlText() {
    }

    public static Extracted extract(String html) {
        if (html == null) return new Extracted("", "");
        String h = html.length() > 2_000_000 ? html.substring(0, 2_000_000) : html;
        String title = "";
        Matcher og = OG_TITLE.matcher(h);
        Matcher t = TITLE.matcher(h);
        if (og.find()) title = og.group(1);
        else if (t.find()) title = t.group(1);
        title = clean(decode(TAG.matcher(title).replaceAll(" ")));

        String body = COMMENT.matcher(h).replaceAll(" ");
        body = DROP.matcher(body).replaceAll(" ");
        Matcher main = MAIN.matcher(body);
        if (main.find()) {
            String inner = main.group(2);
            if (TAG.matcher(inner).replaceAll("").strip().length() > 600) body = inner;
        }
        body = BLOCK.matcher(body).replaceAll("\n");
        body = CELL.matcher(body).replaceAll(" | ");
        body = TAG.matcher(body).replaceAll(" ");
        body = decode(body);
        StringBuilder out = new StringBuilder();
        for (String line : body.split("\n")) {
            String l = line.replaceAll("[ \\t\\x0B\\f\\r\\u00A0]+", " ").strip();
            if (l.length() < 3) continue;
            out.append(l).append('\n');
        }
        return new Extracted(title, out.toString().strip());
    }

    public static String decode(String s) {
        String r = s;
        for (Map.Entry<String, String> e : ENTITIES.entrySet()) r = r.replace(e.getKey(), e.getValue());
        Matcher m = NUM_ENTITY.matcher(r);
        StringBuilder b = new StringBuilder();
        while (m.find()) {
            int code;
            try {
                code = Integer.parseInt(m.group(2), m.group(1).isEmpty() ? 10 : 16);
            } catch (NumberFormatException e) {
                code = '?';
            }
            m.appendReplacement(b, Matcher.quoteReplacement(Character.isValidCodePoint(code) ? new String(Character.toChars(code)) : " "));
        }
        m.appendTail(b);
        return b.toString();
    }

    public static String clean(String s) {
        return s == null ? "" : s.replaceAll("\\s+", " ").strip();
    }
}
