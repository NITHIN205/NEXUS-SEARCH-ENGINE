package com.nexus.classpulse;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/class")
@Tag(name = "Class pulse", description = "Anonymous, noise-protected struggle signals pooled per class")
public class ClassPulseController {

    private final ClassPulseService pulse;

    public ClassPulseController(ClassPulseService pulse) {
        this.pulse = pulse;
    }

    public record ReportRequest(String classCode, List<String> topics) {
    }

    @GetMapping("/candidates")
    @Operation(summary = "Public word list used for randomized-response noise")
    public Map<String, Object> candidates() {
        return Map.of("candidates", pulse.candidates(), "keepProbability", ClassPulseService.KEEP);
    }

    @PostMapping("/report")
    @Operation(summary = "Add one anonymous, noise-protected report of struggle topics to a class pool")
    public Map<String, Object> report(@RequestBody ReportRequest body, HttpServletRequest r) {
        String f = r.getHeader("X-Forwarded-For");
        pulse.report(body.classCode(), body.topics(), f != null && !f.isBlank() ? f.split(",")[0].strip() : r.getRemoteAddr());
        return Map.of("accepted", true);
    }

    @GetMapping("/insights")
    @Operation(summary = "What a class struggles with (noise removed; topics with fewer than 3 reports hidden)")
    public ClassPulseService.Insights insights(@RequestParam String classCode) {
        return pulse.insights(classCode);
    }
}
