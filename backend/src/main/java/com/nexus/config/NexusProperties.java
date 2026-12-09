package com.nexus.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.List;

/** Application settings bound from the {@code nexus.*} namespace. */
@ConfigurationProperties(prefix = "nexus")
public class NexusProperties {

    private final Storage storage = new Storage();
    private final Search search = new Search();
    private final Cors cors = new Cors();
    private final Ai ai = new Ai();
    private final Groq groq = new Groq();
    private final Sarvam sarvam = new Sarvam();

    public Storage getStorage() {
        return storage;
    }

    public Search getSearch() {
        return search;
    }

    public Cors getCors() {
        return cors;
    }

    public Ai getAi() {
        return ai;
    }

    public Sarvam getSarvam() {
        return sarvam;
    }

    public Groq getGroq() {
        return groq;
    }

    public static class Storage {
        /** Directory where original uploaded files are kept. */
        private String directory = "./data/uploads";

        public String getDirectory() {
            return directory;
        }

        public void setDirectory(String directory) {
            this.directory = directory;
        }
    }

    public static class Search {
        /** Upper bound for the {@code limit} parameter of a search request. */
        private int maxLimit = 50;
        private final Bm25 bm25 = new Bm25();

        public int getMaxLimit() {
            return maxLimit;
        }

        public void setMaxLimit(int maxLimit) {
            this.maxLimit = maxLimit;
        }

        public Bm25 getBm25() {
            return bm25;
        }
    }

    public static class Bm25 {
        private double k1 = 1.5;
        private double b = 0.75;

        public double getK1() {
            return k1;
        }

        public void setK1(double k1) {
            this.k1 = k1;
        }

        public double getB() {
            return b;
        }

        public void setB(double b) {
            this.b = b;
        }
    }

    public static class Cors {
        private List<String> allowedOrigins = new ArrayList<>(List.of("http://localhost:5173"));

        public List<String> getAllowedOrigins() {
            return allowedOrigins;
        }

        public void setAllowedOrigins(List<String> allowedOrigins) {
            this.allowedOrigins = allowedOrigins;
        }
    }

    /** NEXUS AI answer engine (retrieval-augmented generation over the indexed documents). */
    public static class Ai {
        /** Gemini API key. Empty disables the answer engine; search keeps working. */
        private String apiKey = "";
        /** Preferred Gemini model; if unavailable the client falls back to an available Flash model. */
        private String model = "gemini-2.5-flash";
        private String endpoint = "https://generativelanguage.googleapis.com/v1beta";
        private int timeoutSeconds = 25;
        /** Documents retrieved as candidate sources for one answer. */
        private int maxSources = 6;
        /** Passages taken from each retrieved document. */
        private int passagesPerDocument = 2;
        /** Upper bound on characters of context sent to the model. */
        private int maxContextChars = 9000;

        public boolean isConfigured() {
            return apiKey != null && !apiKey.isBlank();
        }

        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }
        public String getEndpoint() { return endpoint; }
        public void setEndpoint(String endpoint) { this.endpoint = endpoint; }
        public int getTimeoutSeconds() { return timeoutSeconds; }
        public void setTimeoutSeconds(int timeoutSeconds) { this.timeoutSeconds = timeoutSeconds; }
        public int getMaxSources() { return maxSources; }
        public void setMaxSources(int maxSources) { this.maxSources = maxSources; }
        public int getPassagesPerDocument() { return passagesPerDocument; }
        public void setPassagesPerDocument(int passagesPerDocument) { this.passagesPerDocument = passagesPerDocument; }
        public int getMaxContextChars() { return maxContextChars; }
        public void setMaxContextChars(int maxContextChars) { this.maxContextChars = maxContextChars; }
    }

    /** Groq (free tier, OpenAI-compatible). When a key is set, NEXUS AI uses Groq instead of Gemini. */
    public static class Groq {
        private String apiKey = "";
        private String model = "openai/gpt-oss-120b";
        private String endpoint = "https://api.groq.com/openai/v1";

        public boolean isConfigured() {
            return apiKey != null && !apiKey.isBlank();
        }

        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }
        public String getEndpoint() { return endpoint; }
        public void setEndpoint(String endpoint) { this.endpoint = endpoint; }
    }

    /** Sarvam AI Bulbul text-to-speech (natural Indian English voices). Optional: without a key the browser voice is used. */
    public static class Sarvam {
        private String apiKey = "";
        private String model = "bulbul:v4-flash";
        private String speaker = "kalpit_en_edtech";
        private String endpoint = "https://api.sarvam.ai/text-to-speech";
        private double pace = 1.0;

        public boolean isConfigured() {
            return apiKey != null && !apiKey.isBlank();
        }

        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }
        public String getSpeaker() { return speaker; }
        public void setSpeaker(String speaker) { this.speaker = speaker; }
        public String getEndpoint() { return endpoint; }
        public void setEndpoint(String endpoint) { this.endpoint = endpoint; }
        public double getPace() { return pace; }
        public void setPace(double pace) { this.pace = pace; }
    }
}
