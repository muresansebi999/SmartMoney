package com.smartmoney.backend.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.util.Base64;
import java.util.List;
import java.util.Map;

@Service
public class GeminiService {

    @Value("${gemini.api.key}")
    private String apiKey;

    private final RestClient restClient = RestClient.create();
    private final ObjectMapper objectMapper = new ObjectMapper();

    private static final String GEMINI_URL =
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=";

    public JsonNode extractReceiptData(byte[] imageBytes, String mimeType) throws Exception {
        String base64Image = Base64.getEncoder().encodeToString(imageBytes);

        String prompt = """
            Analizeaza aceasta imagine a unui bon fiscal si extrage datele STRICT in format JSON valid, fara text suplimentar sau markdown.
            Structura JSON obligatorie:
            {
              "storeName": "Numele magazinului/restaurantului",
              "city": "Orasul (dedus din adresa sau 'Necunoscut')",
              "country": "Tara (dedusa din adresa/moneda, ex: 'Romania', 'Italia')",
              "currency": "Moneda (ex: 'RON', 'EUR')",
              "totalAmount": 0.00,
              "items": [
                {
                  "productName": "Nume produs",
                  "categoryName": "Una dintre: Alimente, Dining & Oras, Alcool, Curatenie, Auto, Utilitati, Altele",
                  "specificTag": "Eticheta detaliata (ex: Alcool - In oras, Alcool - Magazin, Carne, Lactate)",
                  "price": 0.00,
                  "quantity": 1
                }
              ]
            }
            """;

        Map<String, Object> requestBody = Map.of(
            "contents", List.of(Map.of(
                "parts", List.of(
                    Map.of("text", prompt),
                    Map.of("inline_data", Map.of(
                        "mime_type", mimeType != null ? mimeType : "image/jpeg",
                        "data", base64Image
                    ))
                )
            ))
        );

        String response = restClient.post()
                .uri(GEMINI_URL + apiKey)
                .contentType(MediaType.APPLICATION_JSON)
                .body(requestBody)
                .retrieve()
                .body(String.class);

        JsonNode root = objectMapper.readTree(response);
        String rawText = root.path("candidates").get(0)
                .path("content").path("parts").get(0)
                .path("text").asText();

        String cleanJson = rawText.replaceAll("```json", "").replaceAll("```", "").trim();
        return objectMapper.readTree(cleanJson);
    }

    public String askFinancialAssistant(String userQuestion, String financialContextJson) throws Exception {
        String prompt = """
            Esti un asistent financiar personal inteligent. Raspunde scurt, clar si in limba romana la intrebarea utilizatorului, bazandu-te EXCLUSIV pe datele lui financiare de mai jos:

            DATE FINANCIARE UTILIZATOR:
            %s

            INTREBARE UTILIZATOR:
            %s
            """.formatted(financialContextJson, userQuestion);

        Map<String, Object> requestBody = Map.of(
            "contents", List.of(Map.of(
                "parts", List.of(Map.of("text", prompt))
            ))
        );

        String response = restClient.post()
                .uri(GEMINI_URL + apiKey)
                .contentType(MediaType.APPLICATION_JSON)
                .body(requestBody)
                .retrieve()
                .body(String.class);

        JsonNode root = objectMapper.readTree(response);
        return root.path("candidates").get(0)
                .path("content").path("parts").get(0)
                .path("text").asText();
    }
}