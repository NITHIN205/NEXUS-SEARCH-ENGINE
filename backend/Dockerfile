# --- build stage -------------------------------------------------------------
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src ./src
RUN mvn -q -B package -DskipTests

# --- runtime stage -----------------------------------------------------------
# JDK (not JRE): the "Run code in your notes" feature compiles Java programs in-process with javax.tools.
FROM eclipse-temurin:21-jdk
WORKDIR /app
# Tesseract OCR reads scanned PDF pages that have no text layer (PDF content search).
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng poppler-utils fontconfig \
    && rm -rf /var/lib/apt/lists/*
RUN useradd --system --create-home nexus && mkdir -p /data/uploads && chown -R nexus /data
COPY --from=build /app/target/nexus-backend-1.0.0.jar app.jar
USER nexus
ENV NEXUS_STORAGE_DIR=/data/uploads
EXPOSE 8080
# Memory: the free instance has 512 MB and OCR runs pdftoppm + tesseract as separate processes, so the
# JVM is kept well below the limit (measured peak ~430 MB total while reading a 20-page 300 dpi scan).
# Command-line flags override JAVA_TOOL_OPTIONS. MALLOC_ARENA_MAX limits native allocator bloat.
ENV MALLOC_ARENA_MAX=2
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=45", "-XX:+UseSerialGC", "-Xss256k", "-XX:MaxMetaspaceSize=128m", \
            "-XX:ReservedCodeCacheSize=48m", "-XX:TieredStopAtLevel=1", "-XX:MaxDirectMemorySize=32m", \
            "-jar", "/app/app.jar"]
