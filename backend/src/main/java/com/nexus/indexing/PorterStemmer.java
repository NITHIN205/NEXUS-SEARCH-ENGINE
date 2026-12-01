package com.nexus.indexing;

/**
 * Implementation of the classic Porter (1980) stemming algorithm.
 *
 * <p>The same stemmer is applied to document text at indexing time and to query text at search
 * time, which guarantees that "distributed", "distributing" and "distribution" are matched
 * consistently. The class is stateless and thread-safe: every call works on its own buffer.
 */
public final class PorterStemmer {

    public String stem(String word) {
        if (word == null || word.length() <= 2) {
            return word;
        }
        for (int i = 0; i < word.length(); i++) {
            char c = word.charAt(i);
            if (c < 'a' || c > 'z') {
                return word; // only stem plain lowercase ASCII words; numbers etc. are left as-is
            }
        }
        Buffer b = new Buffer(word);
        b.step1ab();
        if (b.k > 0) {
            b.step1c();
            b.step2();
            b.step3();
            b.step4();
            b.step5();
        }
        return new String(b.chars, 0, b.k + 1);
    }

    private static final class Buffer {
        private char[] chars;
        private int k; // index of last char of current stem
        private int j; // general offset into the stem

        Buffer(String word) {
            this.chars = word.toCharArray();
            this.k = chars.length - 1;
        }

        private boolean cons(int i) {
            switch (chars[i]) {
                case 'a', 'e', 'i', 'o', 'u':
                    return false;
                case 'y':
                    return i == 0 || !cons(i - 1);
                default:
                    return true;
            }
        }

        /** Number of consonant-vowel sequences between 0 and j. */
        private int m() {
            int n = 0;
            int i = 0;
            while (true) {
                if (i > j) return n;
                if (!cons(i)) break;
                i++;
            }
            i++;
            while (true) {
                while (true) {
                    if (i > j) return n;
                    if (cons(i)) break;
                    i++;
                }
                i++;
                n++;
                while (true) {
                    if (i > j) return n;
                    if (!cons(i)) break;
                    i++;
                }
                i++;
            }
        }

        private boolean vowelInStem() {
            for (int i = 0; i <= j; i++) {
                if (!cons(i)) return true;
            }
            return false;
        }

        private boolean doubleC(int idx) {
            if (idx < 1) return false;
            if (chars[idx] != chars[idx - 1]) return false;
            return cons(idx);
        }

        private boolean cvc(int i) {
            if (i < 2 || !cons(i) || cons(i - 1) || !cons(i - 2)) return false;
            char ch = chars[i];
            return ch != 'w' && ch != 'x' && ch != 'y';
        }

        private boolean ends(String s) {
            int l = s.length();
            int o = k - l + 1;
            if (o < 0) return false;
            for (int i = 0; i < l; i++) {
                if (chars[o + i] != s.charAt(i)) return false;
            }
            j = k - l;
            return true;
        }

        private void setTo(String s) {
            int l = s.length();
            int o = j + 1;
            if (o + l > chars.length) {
                char[] bigger = new char[o + l];
                System.arraycopy(chars, 0, bigger, 0, chars.length);
                chars = bigger;
            }
            for (int i = 0; i < l; i++) {
                chars[o + i] = s.charAt(i);
            }
            k = j + l;
        }

        private void r(String s) {
            if (m() > 0) setTo(s);
        }

        void step1ab() {
            if (chars[k] == 's') {
                if (ends("sses")) {
                    k -= 2;
                } else if (ends("ies")) {
                    setTo("i");
                } else if (chars[k - 1] != 's') {
                    k--;
                }
            }
            if (ends("eed")) {
                if (m() > 0) k--;
            } else if ((ends("ed") || ends("ing")) && vowelInStem()) {
                k = j;
                if (ends("at")) {
                    setTo("ate");
                } else if (ends("bl")) {
                    setTo("ble");
                } else if (ends("iz")) {
                    setTo("ize");
                } else if (doubleC(k)) {
                    k--;
                    char ch = chars[k];
                    if (ch == 'l' || ch == 's' || ch == 'z') k++;
                } else {
                    j = k;
                    if (m() == 1 && cvc(k)) setTo("e");
                }
            }
        }

        void step1c() {
            if (ends("y") && vowelInStem()) chars[k] = 'i';
        }

        void step2() {
            if (k == 0) return;
            switch (chars[k - 1]) {
                case 'a' -> {
                    if (ends("ational")) { r("ate"); break; }
                    if (ends("tional")) { r("tion"); }
                }
                case 'c' -> {
                    if (ends("enci")) { r("ence"); break; }
                    if (ends("anci")) { r("ance"); }
                }
                case 'e' -> {
                    if (ends("izer")) { r("ize"); }
                }
                case 'l' -> {
                    if (ends("bli")) { r("ble"); break; }
                    if (ends("alli")) { r("al"); break; }
                    if (ends("entli")) { r("ent"); break; }
                    if (ends("eli")) { r("e"); break; }
                    if (ends("ousli")) { r("ous"); }
                }
                case 'o' -> {
                    if (ends("ization")) { r("ize"); break; }
                    if (ends("ation")) { r("ate"); break; }
                    if (ends("ator")) { r("ate"); }
                }
                case 's' -> {
                    if (ends("alism")) { r("al"); break; }
                    if (ends("iveness")) { r("ive"); break; }
                    if (ends("fulness")) { r("ful"); break; }
                    if (ends("ousness")) { r("ous"); }
                }
                case 't' -> {
                    if (ends("aliti")) { r("al"); break; }
                    if (ends("iviti")) { r("ive"); break; }
                    if (ends("biliti")) { r("ble"); }
                }
                case 'g' -> {
                    if (ends("logi")) { r("log"); }
                }
                default -> { }
            }
        }

        void step3() {
            switch (chars[k]) {
                case 'e' -> {
                    if (ends("icate")) { r("ic"); break; }
                    if (ends("ative")) { r(""); break; }
                    if (ends("alize")) { r("al"); }
                }
                case 'i' -> {
                    if (ends("iciti")) { r("ic"); }
                }
                case 'l' -> {
                    if (ends("ical")) { r("ic"); break; }
                    if (ends("ful")) { r(""); }
                }
                case 's' -> {
                    if (ends("ness")) { r(""); }
                }
                default -> { }
            }
        }

        void step4() {
            if (k == 0) return;
            boolean matched;
            switch (chars[k - 1]) {
                case 'a' -> matched = ends("al");
                case 'c' -> matched = ends("ance") || ends("ence");
                case 'e' -> matched = ends("er");
                case 'i' -> matched = ends("ic");
                case 'l' -> matched = ends("able") || ends("ible");
                case 'n' -> matched = ends("ant") || ends("ement") || ends("ment") || ends("ent");
                case 'o' -> matched = (ends("ion") && j >= 0 && (chars[j] == 's' || chars[j] == 't'))
                        || ends("ou");
                case 's' -> matched = ends("ism");
                case 't' -> matched = ends("ate") || ends("iti");
                case 'u' -> matched = ends("ous");
                case 'v' -> matched = ends("ive");
                case 'z' -> matched = ends("ize");
                default -> matched = false;
            }
            if (matched && m() > 1) k = j;
        }

        void step5() {
            j = k;
            if (chars[k] == 'e') {
                int a = m();
                if (a > 1 || (a == 1 && !cvc(k - 1))) k--;
            }
            if (chars[k] == 'l' && doubleC(k) && m() > 1) k--;
        }
    }
}
