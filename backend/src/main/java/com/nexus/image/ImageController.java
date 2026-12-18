package com.nexus.image;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;

/** Image generation for Search: "generate an image of …", "draw …". */
@RestController
@RequestMapping("/api/images")
public class ImageController {

    private final ImageService images;

    public ImageController(ImageService images) {
        this.images = images;
    }

    @GetMapping("/generate")
    @Operation(summary = "Generate an image from a text description (returns the image itself)")
    public ResponseEntity<byte[]> generate(@RequestParam String prompt,
                                           @RequestParam(defaultValue = "1024") int width,
                                           @RequestParam(defaultValue = "1024") int height,
                                           @RequestParam(defaultValue = "0") long seed,
                                           HttpServletRequest request) {
        String fwd = request.getHeader("X-Forwarded-For");
        String ip = fwd == null || fwd.isBlank() ? request.getRemoteAddr() : fwd.split(",")[0].strip();
        ImageService.Image img = images.generate(prompt, width, height, seed, ip);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(img.contentType()))
                .cacheControl(CacheControl.maxAge(Duration.ofDays(7)).cachePrivate())
                .body(img.bytes());
    }
}
