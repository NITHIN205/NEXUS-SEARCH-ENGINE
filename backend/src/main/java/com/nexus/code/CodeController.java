package com.nexus.code;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/code")
public class CodeController {

    private final CodeService code;

    public CodeController(CodeService code) {
        this.code = code;
    }

    @GetMapping("/programs")
    public CodeService.ProgramsResponse programs() {
        return code.programs();
    }

    @PostMapping("/run")
    public CodeService.RunResponse run(@RequestBody CodeService.RunRequest request, HttpServletRequest http) {
        String forwarded = http.getHeader("X-Forwarded-For");
        String ip = forwarded != null && !forwarded.isBlank() ? forwarded.split(",")[0].strip() : http.getRemoteAddr();
        return code.run(request, ip);
    }
}
