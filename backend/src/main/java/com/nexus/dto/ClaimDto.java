package com.nexus.dto;

import java.util.List;

/**
 * Evidence meter for one sentence of an AI answer: which sources back it and how strongly.
 * strength: STRONG (3+ documents), MODERATE (2), SINGLE (1 cited document), WEAK (only loosely
 * matched, not cited), UNSUPPORTED (no source contains it).
 */
public record ClaimDto(String text, List<Integer> cited, List<Integer> supporting, int documents, int pages, String strength) {
}
