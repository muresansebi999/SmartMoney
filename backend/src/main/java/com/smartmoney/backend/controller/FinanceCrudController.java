package com.smartmoney.backend.controller;

import com.smartmoney.backend.model.*;
import com.smartmoney.backend.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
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
    private final BudgetRepository budgetRepository;
    private final SavingsGoalRepository savingsGoalRepository;
    private final ReceiptRepository receiptRepository;
    private final ReceiptItemRepository receiptItemRepository;

    // 1. Register (+ creare categorii implicite)
    @PostMapping("/auth/register")
    public ResponseEntity<?> register(@RequestBody User user) {
        if (userRepository.findByEmail(user.getEmail()).isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Email deja folosit"));
        }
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
        return ResponseEntity.ok(savedUser);
    }

    // 2. Login
    @PostMapping("/auth/login")
    public ResponseEntity<?> login(@RequestBody Map<String, String> creds) {
        return userRepository.findByEmail(creds.get("email"))
                .filter(u -> u.getPassword().equals(creds.get("password")))
                .<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElse(ResponseEntity.status(401).body(Map.of("error", "Date incorecte")));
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

    // 8. Delete Receipt
    @DeleteMapping("/receipts/{id}")
    public ResponseEntity<?> deleteReceipt(@PathVariable Long id) {
        receiptRepository.deleteById(id);
        return ResponseEntity.ok().build();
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

    // 12. Set Budget
    @PostMapping("/budgets/{userId}")
    public Budget setBudget(@PathVariable Long userId, @RequestBody Map<String, Object> body) {
        User user = userRepository.findById(userId).orElseThrow();
        Category cat = categoryRepository.findById(Long.valueOf(body.get("categoryId").toString())).orElseThrow();
        Budget b = new Budget();
        b.setUser(user);
        b.setCategory(cat);
        b.setLimitAmount(new java.math.BigDecimal(body.get("limitAmount").toString()));
        b.setMonth(body.containsKey("month") ? (Integer) body.get("month") : LocalDate.now().getMonthValue());
        b.setYear(body.containsKey("year") ? (Integer) body.get("year") : LocalDate.now().getYear());
        return budgetRepository.save(b);
    }

    // 13. Get Budgets
    @GetMapping("/budgets/{userId}")
    public List<Budget> getBudgets(@PathVariable Long userId) {
        LocalDate now = LocalDate.now();
        return budgetRepository.findByUserIdAndMonthAndYear(userId, now.getMonthValue(), now.getYear());
    }

    // 14. Create & Get Savings Goals
    @PostMapping("/savings-goals/{userId}")
    public SavingsGoal createGoal(@PathVariable Long userId, @RequestBody SavingsGoal goal) {
        goal.setUser(userRepository.findById(userId).orElseThrow());
        return savingsGoalRepository.save(goal);
    }

    @GetMapping("/savings-goals/{userId}")
    public List<SavingsGoal> getGoals(@PathVariable Long userId) {
        return savingsGoalRepository.findByUserId(userId);
    }
}