package com.nexus.research;

import jakarta.validation.constraints.Size;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/insights/research")
public class ResearchController {

    public record StartRequest(@Size(max = 300) String goal) {
    }

    private final ResearchService research;

    public ResearchController(ResearchService research) {
        this.research = research;
    }

    @PostMapping
    public ResearchService.JobView start(@RequestBody StartRequest request) {
        return research.start(request.goal());
    }

    @GetMapping("/{id}")
    public ResearchService.JobView get(@PathVariable String id) {
        return research.get(id);
    }
}
