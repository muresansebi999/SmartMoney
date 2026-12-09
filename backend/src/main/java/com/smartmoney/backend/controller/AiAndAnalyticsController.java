package com.smartmoney.backend.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartmoney.backend.model.*;
import com.smartmoney.backend.repository.*;
import com.smartmoney.backend.service.GeminiService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins = "*")
@RequiredArgsConstructor
public class AiAndAnalyticsController {

    private final GeminiService geminiService;
    private final UserRepository userRepository;
    private final CategoryRepository categoryRepository;
    private final ReceiptRepository receiptRepository;
    private final ReceiptItemRepository receiptItemRepository;
    private final ManualTransactionRepository manualTransactionRepository;
    private final BudgetRepository budgetRepository;
    private final AiChatLogRepository aiChatLogRepository;
    private final SimpMessagingTemplate messagingTemplate;
    private final ObjectMapper objectMapper = new ObjectMapper();

    /** Converts "12.50", "12,50", "1.234,50 RON" etc. into a BigDecimal; returns 0 if unreadable. */
    private BigDecimal parseAmount(String raw) {
        if (raw == null) return BigDecimal.ZERO;
        String s = raw.replaceAll("[^0-9,.-]", "");
        if (s.contains(",") && s.contains(".")) {
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
                s = s.replace(".", "").replace(",", ".");
            } else {
                s = s.replace(",", "");
            }
        } else if (s.contains(",")) {
            s = s.replace(",", ".");
        }
        try {
            return new BigDecimal(s);
        } catch (NumberFormatException e) {
            return BigDecimal.ZERO;
        }
    }

    @PostMapping("/receipts/scan/{userId}")
    public ResponseEntity<?> scanReceipt(@PathVariable Long userId, @RequestParam("file") MultipartFile file) {
        try {
            User user = userRepository.findById(userId).orElseThrow();
            JsonNode aiData = geminiService.extractReceiptData(file.getBytes(), file.getContentType());

            Receipt receipt = new Receipt();
            receipt.setUser(user);
            receipt.setStoreName(aiData.path("storeName").asText("Magazin Necunoscut"));
            receipt.setCity(aiData.path("city").asText("Necunoscut"));
            receipt.setCountry(aiData.path("country").asText("Romania"));
            receipt.setCurrency(aiData.path("currency").asText("RON"));
            receipt.setTotalAmount(parseAmount(aiData.path("totalAmount").asText("0")));
            receipt.setDate(LocalDateTime.now().toString());
            receipt.setImagePath(file.getOriginalFilename());

            List<ReceiptItem> items = new ArrayList<>();
            for (JsonNode itemNode : aiData.path("items")) {
                ReceiptItem item = new ReceiptItem();
                item.setReceipt(receipt);
                item.setProductName(itemNode.path("productName").asText());
                item.setSpecificTag(itemNode.path("specificTag").asText("General"));
                item.setPrice(parseAmount(itemNode.path("price").asText("0")));
                item.setQuantity(itemNode.path("quantity").asInt(1));

                String catName = itemNode.path("categoryName").asText("Altele");
                Category cat = categoryRepository.findByUserIdAndNameIgnoreCase(userId, catName)
                        .orElseGet(() -> categoryRepository.findByUserIdAndNameIgnoreCase(userId, "Altele").orElse(null));
                item.setCategory(cat);
                items.add(item);
            }
            receipt.setItems(items);
            Receipt saved = receiptRepository.save(receipt);

            Map<String, Object> wsPayload = new HashMap<>();
            wsPayload.put("event", "NEW_RECEIPT");
            wsPayload.put("receiptId", saved.getId());
            wsPayload.put("store", saved.getStoreName());
            messagingTemplate.convertAndSend("/topic/dashboard-update/" + userId, (Object) wsPayload);

            return ResponseEntity.ok(saved);
        } catch (Exception e) {
            return ResponseEntity.status(500).body(Map.of("error", String.valueOf(e.getMessage())));
        }
    }

    @GetMapping("/analytics/dashboard/{userId}")
    public Map<String, Object> getDashboard(@PathVariable Long userId) {
        List<Receipt> receipts = receiptRepository.findByUserIdOrderByDateDesc(userId);
        List<ManualTransaction> manualTxs = manualTransactionRepository.findByUserIdOrderByDateDesc(userId);

        BigDecimal totalReceipts = receipts.stream()
                .map(r -> r.getTotalAmount() != null ? r.getTotalAmount() : BigDecimal.ZERO)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal totalManual = manualTxs.stream()
                .map(m -> m.getAmount() != null ? m.getAmount() : BigDecimal.ZERO)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("totalSpent", totalReceipts.add(totalManual));
        result.put("receiptsCount", receipts.size());
        result.put("recentReceipts", receipts.stream().limit(5).toList());
        result.put("budgets", budgetRepository.findByUserIdAndMonthAndYear(
                userId, LocalDateTime.now().getMonthValue(), LocalDateTime.now().getYear()));
        return result;
    }

    @GetMapping("/analytics/by-category/{userId}")
    public List<Map<String, Object>> getByCategory(@PathVariable Long userId) {
        LocalDateTime start = LocalDateTime.now().minusMonths(1);
        LocalDateTime end = LocalDateTime.now().plusDays(1);

        // Receipt.date is stored as an ISO String, so the query compares ISO Strings
        // (ISO-8601 strings sort chronologically).
        List<Object[]> results = receiptItemRepository.sumByCategoryAndDateRange(
                userId, start.toString(), end.toString());

        Map<String, BigDecimal> totals = new LinkedHashMap<>();
        if (results != null) {
            for (Object[] row : results) {
                if (row != null && row.length >= 2 && row[0] != null) {
                    BigDecimal val = row[1] instanceof BigDecimal
                            ? (BigDecimal) row[1]
                            : new BigDecimal(String.valueOf(row[1] != null ? row[1] : "0"));
                    totals.merge(String.valueOf(row[0]), val, BigDecimal::add);
                }
            }
        }

        // Manual transactions: same period as receipts (last month)
        List<ManualTransaction> manualTxs = manualTransactionRepository.findByUserIdOrderByDateDesc(userId);
        for (ManualTransaction tx : manualTxs) {
            if (tx.getDate() != null && tx.getDate().isBefore(start)) continue;
            String catName = (tx.getCategory() != null && tx.getCategory().getName() != null)
                    ? tx.getCategory().getName()
                    : "Altele";
            BigDecimal amt = tx.getAmount() != null ? tx.getAmount() : BigDecimal.ZERO;
            totals.merge(catName, amt, BigDecimal::add);
        }

        List<Map<String, Object>> response = new ArrayList<>();
        for (Map.Entry<String, BigDecimal> entry : totals.entrySet()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("category", entry.getKey());
            row.put("total", entry.getValue());
            response.add(row);
        }
        return response;
    }

    @GetMapping("/analytics/location-filter/{userId}")
    public List<ReceiptItem> filterByLocation(@PathVariable Long userId,
                                              @RequestParam(required = false) String city,
                                              @RequestParam(required = false) String country,
                                              @RequestParam(required = false) String tag) {
        return receiptItemRepository.findByLocationAndTag(userId, city, country, tag);
    }

    /**
     * Builds the context sent to the AI from plain values only (no entities):
     * no LocalDateTime for Jackson, no user/password data, no recursion, bounded size.
     */
    private Map<String, Object> buildAiContext(Long userId, List<Receipt> receipts, List<ManualTransaction> manualTxs) {
        List<Map<String, Object>> receiptList = new ArrayList<>();
        for (Receipt rc : receipts.stream().limit(100).toList()) {
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("store", rc.getStoreName());
            r.put("city", rc.getCity());
            r.put("country", rc.getCountry());
            r.put("currency", rc.getCurrency());
            r.put("total", rc.getTotalAmount());
            r.put("date", rc.getDate());

            List<Map<String, Object>> itemList = new ArrayList<>();
            if (rc.getItems() != null) {
                for (ReceiptItem it : rc.getItems()) {
                    Map<String, Object> i = new LinkedHashMap<>();
                    i.put("product", it.getProductName());
                    i.put("category", it.getCategory() != null ? it.getCategory().getName() : "Altele");
                    i.put("price", it.getPrice());
                    i.put("quantity", it.getQuantity());
                    itemList.add(i);
                }
            }
            r.put("items", itemList);
            receiptList.add(r);
        }

        List<Map<String, Object>> manualList = new ArrayList<>();
        for (ManualTransaction tx : manualTxs.stream().limit(100).toList()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("title", tx.getTitle());
            m.put("category", tx.getCategory() != null ? tx.getCategory().getName() : "Altele");
            m.put("amount", tx.getAmount());
            m.put("date", tx.getDate() != null ? tx.getDate().toString() : null);
            manualList.add(m);
        }

        Map<String, Object> ctx = new LinkedHashMap<>();
        ctx.put("currency", "RON");
        ctx.put("today", LocalDateTime.now().toString());
        ctx.put("categoryTotalsLastMonth", getByCategory(userId));
        ctx.put("receipts", receiptList);
        ctx.put("manualTransactions", manualList);
        return ctx;
    }

    @PostMapping("/ai/chat/{userId}")
    public ResponseEntity<?> chatWithAi(@PathVariable Long userId, @RequestBody Map<String, String> body) {
        try {
            User user = userRepository.findById(userId).orElseThrow();
            String question = body.get("prompt");
            if (question == null || question.isBlank()) {
                return ResponseEntity.badRequest().body(Map.of("error", "Întrebarea este goală."));
            }

            List<Receipt> receipts = receiptRepository.findByUserIdOrderByDateDesc(userId);
            List<ManualTransaction> manualTxs = manualTransactionRepository.findByUserIdOrderByDateDesc(userId);

            String contextJson = objectMapper.writeValueAsString(buildAiContext(userId, receipts, manualTxs));
            String aiReply = geminiService.askFinancialAssistant(question, contextJson);

            AiChatLog log = new AiChatLog();
            log.setUser(user);
            log.setPrompt(question);
            log.setAiResponse(aiReply);
            aiChatLogRepository.save(log);

            return ResponseEntity.ok(Map.of("prompt", question, "response", aiReply));
        } catch (Exception e) {
            return ResponseEntity.status(500).body(Map.of("error", String.valueOf(e.getMessage())));
        }
    }

    @GetMapping("/ai/chat/{userId}")
    public List<AiChatLog> getChatHistory(@PathVariable Long userId) {
        return aiChatLogRepository.findByUserIdOrderByCreatedAtAsc(userId);
    }
}
