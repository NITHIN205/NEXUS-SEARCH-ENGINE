package com.nexus.service;

/** Test access to package-private helpers of AnswerService. */
public final class AnswerServiceAccess {
    private AnswerServiceAccess() {
    }

    public static boolean multi(String q) {
        return AnswerService.isMultiDocument(q);
    }
}
