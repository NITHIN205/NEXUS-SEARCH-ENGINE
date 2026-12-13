package com.nexus.absence;

import com.nexus.absence.AbsenceCertificates.Verification;
import com.nexus.absence.AbsenceVariants.Variant;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * Certificates of absence: prove that a phrase is NOT in the documents.
 *
 * <ul>
 *   <li>{@code POST /api/absence/variants} — suggested ways of saying the phrase</li>
 *   <li>{@code POST /api/absence/certify} — read every document; issue a signed certificate if nothing matches</li>
 *   <li>{@code POST /api/absence/verify} — check a certificate against the documents as they are now</li>
 *   <li>{@code GET /api/absence/certificates[/{id}]} — certificates issued in this library</li>
 *   <li>{@code GET /api/absence/public-key} — the key that signs certificates, for independent checks</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/absence")
public class AbsenceController {

    public record VariantsRequest(String phrase, Boolean ai) {
    }

    public record CertifyRequest(String phrase, List<Variant> variants, Boolean acceptBlankPages) {
    }

    public record VerifyRequest(String certificate, String id) {
    }

    private final AbsenceService absence;

    public AbsenceController(AbsenceService absence) {
        this.absence = absence;
    }

    @PostMapping("/variants")
    public AbsenceService.VariantsResponse variants(@RequestBody VariantsRequest request) {
        return absence.variants(request.phrase(), Boolean.TRUE.equals(request.ai()));
    }

    @PostMapping("/certify")
    public AbsenceService.CheckResponse certify(@RequestBody CertifyRequest request) {
        return absence.certify(request.phrase(), request.variants(), Boolean.TRUE.equals(request.acceptBlankPages()));
    }

    @PostMapping("/verify")
    public Verification verify(@RequestBody VerifyRequest request) {
        return absence.verify(request.certificate(), request.id());
    }

    @GetMapping("/certificates")
    public List<AbsenceService.CertificateSummary> list(@RequestParam(defaultValue = "50") int limit) {
        return absence.list(limit);
    }

    @GetMapping("/certificates/{id}")
    public AbsenceService.CertificateView get(@PathVariable String id) {
        return absence.get(id);
    }

    /** Self-running demo on sample documents; never reads or changes the library. */
    @GetMapping("/demo")
    public java.util.Map<String, Object> demo() {
        return absence.demo();
    }

    @GetMapping("/public-key")
    public AbsenceService.PublicKeyView publicKey() {
        return absence.publicKey();
    }
}
