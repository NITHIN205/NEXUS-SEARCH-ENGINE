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

    public Storage getStorage() {
        return storage;
    }

    public Search getSearch() {
        return search;
    }

    public Cors getCors() {
        return cors;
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
}
