package com.smartmoney.backend.controller;

import com.smartmoney.backend.model.*;
import com.smartmoney.backend.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins = "*")
@RequiredArgsConstructor
public class FinanceCrudController {

    private final UserRepository userRepository;
    private final CategoryRepository categoryRepository;
    private final ManualTransactionRepository manualTransactionRepository;
    private final ReceiptRepository receiptRepository;
    private final ReceiptItemRepository receiptItemRepository;

    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();

    private Map<String, Object> toSafeUser(User u) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", u.getId());
        m.put("name", u.getName());
        m.put("email", u.getEmail());
        m.put("defaultCurrency", u.getDefaultCurrency());
        return m;
    }

    // 1. Register (+ creare categorii implicite)
    @PostMapping("/auth/register")
    public ResponseEntity<?> register(@RequestBody Map<String, String> body) {
        String email = String.valueOf(body.getOrDefault("email", "")).trim().toLowerCase();
        String password = String.valueOf(body.getOrDefault("password", ""));
        String name = String.valueOf(body.getOrDefault("name", "")).trim();

        if (!email.matches("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")) {
            return ResponseEntity.badRequest().body(Map.of("error", "Adresa de email nu este validă."));
        }
        if (password.length() < 3) {
            return ResponseEntity.badRequest().body(Map.of("error", "Parola trebuie să aibă cel puțin 3 caractere."));
        }
        if (userRepository.findByEmail(email).isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Există deja un cont cu acest email."));
        }

        User user = new User();
        user.setEmail(email);
        user.setPassword(passwordEncoder.encode(password));
        user.setName(name.isEmpty() ? email.substring(0, email.indexOf('@')) : name);
        User savedUser = userRepository.save(user);

        List<List<String>> defaultCats = List.of(
            List.of("Alimente", "🛒", "#4CAF50"),
            List.of("Dining & Oraș", "🍽️", "#FF9800"),
            List.of("Alcool", "🍺", "#E91E63"),
            List.of("Curățenie", "🧼", "#00BCD4"),
            List.of("Auto", "⛽", "#607D8B"),
            List.of("Utilități", "💡", "#9C27B0"),
            List.of("Altele", "📦", "#795548")
        );

        for (List<String> c : defaultCats) {
            Category cat = new Category();
            cat.setUser(savedUser);
            cat.setName(c.get(0));
            cat.setIcon(c.get(1));
            cat.setColorCode(c.get(2));
            categoryRepository.save(cat);
        }
        return ResponseEntity.ok(toSafeUser(savedUser));
    }

    // 2. Login (accepts old plain-text passwords once, then upgrades them to BCrypt)
    @PostMapping("/auth/login")
    public ResponseEntity<?> login(@RequestBody Map<String, String> creds) {
        String rawEmail = String.valueOf(creds.getOrDefault("email", "")).trim();
        String password = String.valueOf(creds.getOrDefault("password", ""));

        User user = userRepository.findByEmail(rawEmail.toLowerCase())
                .or(() -> userRepository.findByEmail(rawEmail))
                .orElse(null);

        boolean ok = false;
        if (user != null && user.getPassword() != null) {
            String stored = user.getPassword();
            if (stored.startsWith("$2")) {
                ok = passwordEncoder.matches(password, stored);
            } else if (stored.equals(password)) {
                ok = true;
                user.setPassword(passwordEncoder.encode(password));
                userRepository.save(user);
            }
        }

        if (!ok) {
            return ResponseEntity.status(401).body(Map.of("error", "Email sau parolă incorectă."));
        }
        return ResponseEntity.ok(toSafeUser(user));
    }

    // 2b. Current user (used by the app to validate a saved session)
    @GetMapping("/users/{id}")
    public ResponseEntity<?> getUser(@PathVariable Long id) {
        return userRepository.findById(id)
                .<ResponseEntity<?>>map(u -> ResponseEntity.ok(toSafeUser(u)))
                .orElse(ResponseEntity.status(404).body(Map.of("error", "Utilizator inexistent.")));
    }

    // 3. Get Categories
    @GetMapping("/categories/{userId}")
    public List<Category> getCategories(@PathVariable Long userId) {
        return categoryRepository.findByUserId(userId);
    }

    // 4. Create Category
    @PostMapping("/categories/{userId}")
    public Category createCategory(@PathVariable Long userId, @RequestBody Category category) {
        User user = userRepository.findById(userId).orElseThrow();
        category.setUser(user);
        return categoryRepository.save(category);
    }

    // 5. Delete Category
    @DeleteMapping("/categories/{id}")
    public ResponseEntity<?> deleteCategory(@PathVariable Long id) {
        categoryRepository.deleteById(id);
        return ResponseEntity.ok().build();
    }

    // 6. Get All Receipts
    @GetMapping("/receipts/user/{userId}")
    public List<Receipt> getReceipts(@PathVariable Long userId) {
        return receiptRepository.findByUserIdOrderByDateDesc(userId);
    }

    // 7. Get Receipt by ID
    @GetMapping("/receipts/{id}")
    public ResponseEntity<Receipt> getReceipt(@PathVariable Long id) {
        return receiptRepository.findById(id)
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    // 8. Delete Receipt (only the owner's; items are removed by cascade)
    @DeleteMapping("/receipts/{userId}/{id}")
    public ResponseEntity<?> deleteReceipt(@PathVariable Long userId, @PathVariable Long id) {
        return receiptRepository.findById(id)
                .filter(r -> r.getUser() != null && userId.equals(r.getUser().getId()))
                .<ResponseEntity<?>>map(r -> {
                    receiptRepository.delete(r);
                    return ResponseEntity.ok(Map.of("deleted", id));
                })
                .orElse(ResponseEntity.status(404).body(Map.of("error", "Bonul nu a fost găsit.")));
    }

    // ---------- helpers for the edit endpoints ----------
    private LocalDateTime parseDate(Object raw) {
        return LocalDateTime.parse(raw.toString().trim());
    }

    private BigDecimal toAmount(Object raw) {
        if (raw == null) throw new NumberFormatException("empty");
        return new BigDecimal(raw.toString().trim().replace(",", "."));
    }

    /** The user's own category by id, or their "Altele" category as a fallback. */
    private Category resolveCategory(Long userId, Object categoryId) {
        if (categoryId != null && !categoryId.toString().isBlank()) {
            Category c = categoryRepository.findById(Long.valueOf(categoryId.toString()))
                    .filter(x -> x.getUser() != null && userId.equals(x.getUser().getId()))
                    .orElse(null);
            if (c != null) return c;
        }
        return categoryRepository.findByUserIdAndNameIgnoreCase(userId, "Altele").orElse(null);
    }

    // 8b. Update Receipt: store, city, country, total and the full list of items
    @PutMapping("/receipts/{userId}/{id}")
    @Transactional
    public ResponseEntity<?> updateReceipt(@PathVariable Long userId, @PathVariable Long id,
                                           @RequestBody Map<String, Object> body) {
        Receipt receipt = receiptRepository.findById(id)
                .filter(r -> r.getUser() != null && userId.equals(r.getUser().getId()))
                .orElse(null);
        if (receipt == null) {
            return ResponseEntity.status(404).body(Map.of("error", "Bonul nu a fost găsit."));
        }

        try {
            if (body.containsKey("storeName")) {
                String name = String.valueOf(body.get("storeName")).trim();
                if (name.isEmpty()) {
                    return ResponseEntity.badRequest().body(Map.of("error", "Numele magazinului nu poate fi gol."));
                }
                receipt.setStoreName(name);
            }
            if (body.containsKey("city")) receipt.setCity(String.valueOf(body.get("city")).trim());
            if (body.containsKey("country")) receipt.setCountry(String.valueOf(body.get("country")).trim());
            if (body.containsKey("date")) receipt.setDate(parseDate(body.get("date")).toString());
            if (body.containsKey("totalAmount")) receipt.setTotalAmount(toAmount(body.get("totalAmount")));

            if (body.get("items") instanceof List<?> rawItems) {
                Map<Long, ReceiptItem> existing = new HashMap<>();
                if (receipt.getItems() != null) {
                    for (ReceiptItem it : receipt.getItems()) existing.put(it.getId(), it);
                } else {
                    receipt.setItems(new ArrayList<>());
                }

                List<ReceiptItem> updated = new ArrayList<>();
                for (Object o : rawItems) {
                    if (!(o instanceof Map<?, ?> m)) continue;

                    ReceiptItem it = null;
                    Object idObj = m.get("id");
                    if (idObj != null && !idObj.toString().isBlank()) {
                        it = existing.get(Long.valueOf(idObj.toString()));
                    }
                    if (it == null) {
                        it = new ReceiptItem();
                        it.setReceipt(receipt);
                        it.setSpecificTag("General");
                    }

                    Object pn = m.get("productName");
                    String productName = pn == null ? "" : pn.toString().trim();
                    if (productName.isEmpty()) {
                        return ResponseEntity.badRequest().body(Map.of("error", "Un produs nu are nume."));
                    }
                    it.setProductName(productName);
                    it.setPrice(toAmount(m.get("price")));
                    Object q = m.get("quantity");
                    it.setQuantity(q == null ? 1 : Math.max(1, (int) Math.round(Double.parseDouble(q.toString()))));
                    it.setCategory(resolveCategory(userId, m.get("categoryId")));
                    updated.add(it);
                }
                // items missing from the list are removed (orphanRemoval)
                receipt.getItems().clear();
                receipt.getItems().addAll(updated);
            }

            return ResponseEntity.ok(receiptRepository.save(receipt));
        } catch (NumberFormatException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Una dintre valorile numerice nu este validă."));
        } catch (DateTimeParseException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Data nu este validă."));
        }
    }

    // 9. Update Receipt Item (Editare manuală dacă AI a greșit ceva)
    @PutMapping("/receipt-items/{id}")
    public ResponseEntity<ReceiptItem> updateReceiptItem(@PathVariable Long id, @RequestBody Map<String, Object> updates) {
        return receiptItemRepository.findById(id).map(item -> {
            if (updates.containsKey("productName")) item.setProductName((String) updates.get("productName"));
            if (updates.containsKey("specificTag")) item.setSpecificTag((String) updates.get("specificTag"));
            if (updates.containsKey("price")) item.setPrice(new java.math.BigDecimal(updates.get("price").toString()));
            if (updates.containsKey("categoryId")) {
                Long catId = Long.valueOf(updates.get("categoryId").toString());
                categoryRepository.findById(catId).ifPresent(item::setCategory);
            }
            return ResponseEntity.ok(receiptItemRepository.save(item));
        }).orElse(ResponseEntity.notFound().build());
    }

    // 10. Create Manual Transaction
    @PostMapping("/manual-transactions/{userId}")
    public ManualTransaction createManualTx(@PathVariable Long userId, @RequestBody Map<String, Object> body) {
        User user = userRepository.findById(userId).orElseThrow();
        ManualTransaction tx = new ManualTransaction();
        tx.setUser(user);
        tx.setTitle((String) body.get("title"));
        tx.setAmount(new java.math.BigDecimal(body.get("amount").toString()));
        if (body.get("categoryId") != null) {
            categoryRepository.findById(Long.valueOf(body.get("categoryId").toString())).ifPresent(tx::setCategory);
        }
        return manualTransactionRepository.save(tx);
    }

    // 11. Get Manual Transactions
    @GetMapping("/manual-transactions/{userId}")
    public List<ManualTransaction> getManualTx(@PathVariable Long userId) {
        return manualTransactionRepository.findByUserIdOrderByDateDesc(userId);
    }

    // 11b. Delete Manual Transaction (only the owner's)
    @DeleteMapping("/manual-transactions/{userId}/{id}")
    public ResponseEntity<?> deleteManualTx(@PathVariable Long userId, @PathVariable Long id) {
        return manualTransactionRepository.findById(id)
                .filter(t -> t.getUser() != null && userId.equals(t.getUser().getId()))
                .<ResponseEntity<?>>map(t -> {
                    manualTransactionRepository.delete(t);
                    return ResponseEntity.ok(Map.of("deleted", id));
                })
                .orElse(ResponseEntity.status(404).body(Map.of("error", "Cheltuiala nu a fost găsită.")));
    }

    // 11c. Update Manual Transaction (title, amount, category)
    @PutMapping("/manual-transactions/{userId}/{id}")
    public ResponseEntity<?> updateManualTx(@PathVariable Long userId, @PathVariable Long id,
                                            @RequestBody Map<String, Object> body) {
        ManualTransaction tx = manualTransactionRepository.findById(id)
                .filter(t -> t.getUser() != null && userId.equals(t.getUser().getId()))
                .orElse(null);
        if (tx == null) {
            return ResponseEntity.status(404).body(Map.of("error", "Cheltuiala nu a fost găsită."));
        }
        try {
            if (body.containsKey("title")) tx.setTitle(String.valueOf(body.get("title")).trim());
            if (body.containsKey("date")) tx.setDate(parseDate(body.get("date")));
            if (body.containsKey("amount")) {
                BigDecimal amount = toAmount(body.get("amount"));
                if (amount.signum() <= 0) {
                    return ResponseEntity.badRequest().body(Map.of("error", "Suma trebuie să fie mai mare ca 0."));
                }
                tx.setAmount(amount);
            }
            if (body.containsKey("categoryId")) tx.setCategory(resolveCategory(userId, body.get("categoryId")));
            return ResponseEntity.ok(manualTransactionRepository.save(tx));
        } catch (NumberFormatException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Suma nu este validă."));
        } catch (DateTimeParseException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Data nu este validă."));
        }
    }
}
