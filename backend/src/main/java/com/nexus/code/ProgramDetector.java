package com.nexus.code;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds runnable Java programs inside document text (lecture notes, PDFs): every class with a
 * {@code main} method, plus the helper classes from the same document that it uses. Repairs the usual
 * PDF-extraction damage (curly quotes, odd dashes, ligatures, non-breaking spaces).
 */
public final class ProgramDetector {

    public record Program(String className, String code, int offset) {
    }

    private static final Pattern MAIN = Pattern.compile("static\\s+(?:final\\s+)?void\\s+main\\s*\\(");
    private static final Pattern TYPE_DECL = Pattern.compile(
            "(?<![\\w.])((?:(?:public|final|abstract|static|sealed|strictfp)\\s+)*)(class|interface|enum|record)\\s+([A-Z_$][\\w$]*)");
    private static final Pattern IMPORT = Pattern.compile("^\\s*import\\s+(?:static\\s+)?[\\w.]+(?:\\.\\*)?\\s*;", Pattern.MULTILINE);
    private static final int MAX_PROGRAMS = 40;

    private ProgramDetector() {
    }

    /** Normalizes characters that PDF text extraction typically mangles inside code. */
    public static String clean(String s) {
        if (s == null) return "";
        return s.replace('“', '"').replace('”', '"').replace('„', '"').replace('″', '"')
                .replace('‘', '\'').replace('’', '\'').replace('′', '\'')
                .replace('–', '-').replace('—', '-').replace('−', '-')
                .replace(' ', ' ').replace(' ', ' ').replace('​', "".isEmpty() ? ' ' : ' ')
                .replace("ﬁ", "fi").replace("ﬂ", "fl").replace("ﬀ", "ff")
                .replace('…', '.')
                .replace("\r\n", "\n").replace('\r', '\n');
    }

    private record Block(String name, int start, int end, int declStart) {
    }

    public static List<Program> detect(String raw) {
        String text = clean(raw);
        // Every brace-matched top-level-looking type declaration in the document.
        List<Block> blocks = new ArrayList<>();
        Matcher m = TYPE_DECL.matcher(text);
        int searchFrom = 0;
        while (m.find(searchFrom)) {
            int open = text.indexOf('{', m.end());
            int semicolon = text.indexOf(';', m.end());
            if (open < 0 || open - m.end() > 300 || (semicolon >= 0 && semicolon < open && !"record".equals(m.group(2)))) {
                searchFrom = m.end();
                continue;
            }
            int close = matchBrace(text, open);
            if (close < 0) {
                searchFrom = m.end();
                continue;
            }
            blocks.add(new Block(m.group(3), m.start(), close + 1, m.start()));
            searchFrom = m.end(); // nested types are found too; containment is resolved below
        }
        // Keep outermost blocks only.
        List<Block> outer = new ArrayList<>();
        for (Block b : blocks) {
            boolean nested = false;
            for (Block o : blocks) {
                if (o != b && o.start() < b.start() && o.end() >= b.end()) {
                    nested = true;
                    break;
                }
            }
            if (!nested) outer.add(b);
        }
        Map<String, Block> byName = new LinkedHashMap<>();
        for (Block b : outer) byName.putIfAbsent(b.name(), b);

        List<Program> programs = new ArrayList<>();
        Set<String> seenCode = new LinkedHashSet<>();
        for (Block b : outer) {
            String body = text.substring(b.start(), b.end());
            if (!MAIN.matcher(body).find()) continue;
            // Helper types this program uses (transitively), defined elsewhere in the same document.
            Set<String> needed = new LinkedHashSet<>();
            collectHelpers(text, body, byName, b.name(), needed);
            StringBuilder code = new StringBuilder();
            Set<String> imports = new LinkedHashSet<>();
            int windowStart = Math.max(0, b.start() - 1500);
            Matcher im = IMPORT.matcher(text.substring(windowStart, b.start()));
            while (im.find()) imports.add(im.group().strip());
            if (imports.isEmpty() && body.matches("(?s).*\\b(Scanner|ArrayList|List|Map|HashMap|Arrays|Random)\\b.*")) imports.add("import java.util.*;");
            if (!imports.isEmpty()) code.append(String.join("\n", imports)).append("\n\n");
            for (String h : needed) {
                Block hb = byName.get(h);
                code.append(stripPublic(text.substring(hb.start(), hb.end()))).append("\n\n");
            }
            code.append(ensurePublic(body)).append('\n');
            String program = code.toString().replaceAll("[ \\t]+\\n", "\n").strip() + "\n";
            if (seenCode.add(program)) programs.add(new Program(b.name(), program, b.start()));
            if (programs.size() >= MAX_PROGRAMS) break;
        }
        return programs;
    }

    private static void collectHelpers(String text, String body, Map<String, Block> byName, String self, Set<String> needed) {
        for (Map.Entry<String, Block> e : byName.entrySet()) {
            String name = e.getKey();
            if (name.equals(self) || needed.contains(name)) continue;
            if (Pattern.compile("(?<![\\w$])" + Pattern.quote(name) + "(?![\\w$])").matcher(body).find()) {
                String helperBody = text.substring(e.getValue().start(), e.getValue().end());
                if (MAIN.matcher(helperBody).find()) continue; // another program, not a helper
                needed.add(name);
                collectHelpers(text, helperBody, byName, self, needed);
            }
        }
    }

    private static String stripPublic(String decl) {
        return decl.replaceFirst("^public\\s+", "");
    }

    private static String ensurePublic(String decl) {
        return decl.startsWith("public ") ? decl : "public " + decl.replaceFirst("^(?:final\\s+)?", "");
    }

    /** Index of the brace closing the one at {@code open}, skipping strings, chars and comments; -1 if unbalanced. */
    static int matchBrace(String s, int open) {
        int depth = 0;
        for (int i = open; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"') {
                if (s.startsWith("\"\"\"", i)) {
                    int end = s.indexOf("\"\"\"", i + 3);
                    if (end < 0) return -1;
                    i = end + 2;
                    continue;
                }
                i = skipQuoted(s, i, '"');
                if (i < 0) return -1;
            } else if (c == '\'') {
                int j = skipQuoted(s, i, '\'');
                if (j > 0 && j - i <= 8) i = j; // a real char literal; otherwise treat as stray apostrophe
            } else if (c == '/' && i + 1 < s.length() && s.charAt(i + 1) == '/') {
                int nl = s.indexOf('\n', i);
                if (nl < 0) return -1;
                i = nl;
            } else if (c == '/' && i + 1 < s.length() && s.charAt(i + 1) == '*') {
                int end = s.indexOf("*/", i + 2);
                if (end < 0) return -1;
                i = end + 1;
            } else if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) return i;
            }
            if (i - open > 60_000) return -1;
        }
        return -1;
    }

    private static int skipQuoted(String s, int i, char q) {
        for (int j = i + 1; j < s.length(); j++) {
            char c = s.charAt(j);
            if (c == '\\') {
                j++;
            } else if (c == q) {
                return j;
            } else if (c == '\n') {
                return q == '"' ? j : -1; // unterminated string on this line: stop at the line end
            }
        }
        return -1;
    }
}
