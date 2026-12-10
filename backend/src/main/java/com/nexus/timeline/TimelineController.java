package com.nexus.timeline;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Idea Evolution Timeline: start a job, then poll it. */
@RestController
@RequestMapping("/api/timeline")
public class TimelineController {

    public record StartRequest(String topic) {
    }

    private final TimelineService timeline;

    public TimelineController(TimelineService timeline) {
        this.timeline = timeline;
    }

    @PostMapping
    public TimelineService.View start(@RequestBody StartRequest request) {
        return timeline.start(request.topic());
    }

    @GetMapping("/{id}")
    public TimelineService.View get(@PathVariable String id) {
        return timeline.get(id);
    }
}
