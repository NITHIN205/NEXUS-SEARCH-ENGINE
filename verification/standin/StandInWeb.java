import com.nexus.absence.AbsenceJson;
import com.sun.net.httpserver.HttpExchange;

import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.*;

/**
 * LOCAL VERIFICATION STAND-IN for GET /api/web/search. This sandbox has no internet, so it returns
 * clearly fake results with the same JSON shape as WebResultsController, to test the interface.
 */
final class StandInWeb {
    static void handle(HttpExchange ex) throws IOException {
        Map<String, String> params = new HashMap<>();
        String raw = ex.getRequestURI().getRawQuery();
        if (raw != null) for (String kv : raw.split("&")) {
            int i = kv.indexOf('=');
            if (i > 0) params.put(kv.substring(0, i), URLDecoder.decode(kv.substring(i + 1), StandardCharsets.UTF_8));
        }
        String q = params.getOrDefault("q", "").strip();
        int page = Integer.parseInt(params.getOrDefault("page", "1"));
        if (q.isEmpty()) { StandInServer.error(ex, 400, "INVALID_REQUEST", "Type something to search the web."); return; }
        List<Object> results = new ArrayList<>();
        String[] sites = {"en.wikipedia.org", "www.geeksforgeeks.org", "www.youtube.com", "www.w3schools.com", "www.thehindu.com",
                "stackoverflow.com", "www.britannica.com", "medium.com", "www.javatpoint.com", "www.indiatoday.in"};
        for (int i = 0; i < 10; i++) {
            int n = (page - 1) * 10 + i + 1;
            String site = sites[i].replaceFirst("^www\\.", "");
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("title", q + " — result " + n);
            r.put("url", "https://" + sites[i] + "/" + q.replace(' ', '-') + "/" + n);
            r.put("site", site);
            r.put("snippet", "Stand-in result " + n + " about " + q + ". In the real site this is the search engine's description of the page.");
            r.put("published", null);
            results.add(r);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("query", q); out.put("page", page); out.put("results", results); out.put("hasMore", page < 3); out.put("note", null);
        StandInServer.send(ex, 200, AbsenceJson.write(out));
    }
}
