package com.nexus.config;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class OpenApiConfig {

    @Bean
    public OpenAPI nexusOpenApi() {
        return new OpenAPI().info(new Info()
                .title("NEXUS Search API")
                .version("1.0.0")
                .description("Document ingestion, inverted indexing and BM25 / TF-IDF ranked retrieval.")
                .license(new License().name("MIT")));
    }
}
