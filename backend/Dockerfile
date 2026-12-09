# --- build stage -------------------------------------------------------------
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src ./src
RUN mvn -q -B package -DskipTests

# --- runtime stage -----------------------------------------------------------
FROM eclipse-temurin:21-jre
WORKDIR /app
# Tesseract OCR reads scanned PDF pages that have no text layer (PDF content search).
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng fontconfig \
    && rm -rf /var/lib/apt/lists/*
RUN useradd --system --create-home nexus && mkdir -p /data/uploads && chown -R nexus /data
COPY --from=build /app/target/nexus-backend-1.0.0.jar app.jar
USER nexus
ENV NEXUS_STORAGE_DIR=/data/uploads
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
