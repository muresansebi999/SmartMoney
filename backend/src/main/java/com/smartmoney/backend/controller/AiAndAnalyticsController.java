package com.smartmoney.backend.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartmoney.backend.model.*;
import com.smartmoney.backend.repository.*;
import com.smartmoney.backend.service.GeminiService;
import com.smartmoney.backend.service.PlanningService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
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
    private final PlanningService planningService;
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

    /**
     * Spending per category.
     *  - ?year=2026&month=11  -> that calendar month
     *  - ?all=true            -> all time
     *  - no parameters        -> last 30 days (old behaviour)
     */
    @GetMapping("/analytics/by-category/{userId}")
    public List<Map<String, Object>> getByCategory(@PathVariable Long userId,
                                                   @RequestParam(required = false) Integer year,
                                                   @RequestParam(required = false) Integer month,
                                                   @RequestParam(defaultValue = "false") boolean all) {
        LocalDateTime start;
        LocalDateTime end;
        if (all) {
            start = LocalDateTime.of(1970, 1, 1, 0, 0);
            end = LocalDateTime.of(9999, 12, 31, 23, 59, 59);
        } else if (year != null && month != null && month >= 1 && month <= 12) {
            YearMonth ym = YearMonth.of(year, month);
            start = ym.atDay(1).atStartOfDay();
            end = ym.plusMonths(1).atDay(1).atStartOfDay().minusNanos(1);
        } else {
            start = LocalDateTime.now().minusMonths(1);
            end = LocalDateTime.now().plusDays(1);
        }
        return categoryTotals(userId, start, end);
    }

    private List<Map<String, Object>> categoryTotals(Long userId, LocalDateTime start, LocalDateTime end) {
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

        // Manual transactions in the same period
        List<ManualTransaction> manualTxs = manualTransactionRepository.findByUserIdOrderByDateDesc(userId);
        for (ManualTransaction tx : manualTxs) {
            if (tx.getDate() != null && (tx.getDate().isBefore(start) || tx.getDate().isAfter(end))) continue;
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

    /**
     * Total spending per month, oldest first, empty months included.
     * Returns at least the last `months` months and extends back to the first month that has data (max 120).
     */
    @GetMapping("/analytics/monthly/{userId}")
    public List<Map<String, Object>> getMonthly(@PathVariable Long userId,
                                                @RequestParam(defaultValue = "12") int months) {
        return monthlyTotals(userId, Math.min(Math.max(months, 1), 120));
    }

    private List<Map<String, Object>> monthlyTotals(Long userId, int minMonths) {
        Map<YearMonth, BigDecimal> receiptTotals = new HashMap<>();
        Map<YearMonth, BigDecimal> manualTotals = new HashMap<>();

        for (Receipt r : receiptRepository.findByUserIdOrderByDateDesc(userId)) {
            try {
                YearMonth ym = YearMonth.from(LocalDateTime.parse(r.getDate()));
                BigDecimal amt = r.getTotalAmount() != null ? r.getTotalAmount() : BigDecimal.ZERO;
                receiptTotals.merge(ym, amt, BigDecimal::add);
            } catch (Exception ignored) {
                // receipt with an unreadable date: not counted in any month
            }
        }
        for (ManualTransaction t : manualTransactionRepository.findByUserIdOrderByDateDesc(userId)) {
            if (t.getDate() == null) continue;
            BigDecimal amt = t.getAmount() != null ? t.getAmount() : BigDecimal.ZERO;
            manualTotals.merge(YearMonth.from(t.getDate()), amt, BigDecimal::add);
        }

        YearMonth now = YearMonth.now();
        YearMonth earliest = now;
        YearMonth latest = now;
        for (YearMonth ym : receiptTotals.keySet()) {
            if (ym.isBefore(earliest)) earliest = ym;
            if (ym.isAfter(latest)) latest = ym;   // entries dated in the future are included
        }
        for (YearMonth ym : manualTotals.keySet()) {
            if (ym.isBefore(earliest)) earliest = ym;
            if (ym.isAfter(latest)) latest = ym;
        }
        int span = (int) earliest.until(latest, ChronoUnit.MONTHS) + 1;
        int months = Math.min(120, Math.max(minMonths, span));

        List<Map<String, Object>> result = new ArrayList<>();
        for (int i = months - 1; i >= 0; i--) {
            YearMonth ym = latest.minusMonths(i);
            BigDecimal rec = receiptTotals.getOrDefault(ym, BigDecimal.ZERO);
            BigDecimal man = manualTotals.getOrDefault(ym, BigDecimal.ZERO);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("year", ym.getYear());
            row.put("month", ym.getMonthValue());
            row.put("total", rec.add(man));
            row.put("receipts", rec);
            row.put("manual", man);
            result.add(row);
        }
        return result;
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
        ctx.put("categoryTotalsLastMonth", getByCategory(userId, null, null, false));
        ctx.put("monthlyTotals", monthlyTotals(userId, 12));
        ctx.put("budgetsThisMonth", planningService.budgetStatus(userId, YearMonth.now()));
        ctx.put("savingsGoals", planningService.goalsView(userId));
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
