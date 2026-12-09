package com.nexus.ai;

/** A contiguous excerpt of a document with its relevance to the question. */
public record Passage(String text, int start, double score) {
}
