package com.smartmoney.backend.controller;

import com.smartmoney.backend.model.*;
import com.smartmoney.backend.repository.*;
import com.smartmoney.backend.service.PlanningService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.Map;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins = "*")
@RequiredArgsConstructor
public class PlanningController {

    private final PlanningService planningService;
    private final BudgetRepository budgetRepository;
    private final SavingsGoalRepository savingsGoalRepository;
    private final UserRepository userRepository;
    private final CategoryRepository categoryRepository;

    private BigDecimal toAmount(Object raw) {
        if (raw == null) throw new NumberFormatException("empty");
        return new BigDecimal(raw.toString().trim().replace(",", "."));
    }

    private ResponseEntity<?> error(int status, String message) {
        return ResponseEntity.status(status).body(Map.of("error", message));
    }

    // ===================== BUDGETS =====================

    /** Budgets with spent / remaining for one month: GET /api/budgets/{userId}/status?year=2026&month=12 */
    @GetMapping("/budgets/{userId}/status")
    public Map<String, Object> budgetStatus(@PathVariable Long userId,
                                            @RequestParam(required = false) Integer year,
                                            @RequestParam(required = false) Integer month) {
        YearMonth ym = (year != null && month != null && month >= 1 && month <= 12)
                ? YearMonth.of(year, month)
                : YearMonth.now();
        return planningService.budgetStatus(userId, ym);
    }

    /**
     * Create or update a budget (one per category and scope).
     * recurring=true (default): applies to every month. recurring=false: only to the given month/year.
     */
    @PostMapping("/budgets/{userId}")
    @Transactional
    public ResponseEntity<?> saveBudget(@PathVariable Long userId, @RequestBody Map<String, Object> body) {
        try {
            User user = userRepository.findById(userId).orElse(null);
            if (user == null) return error(404, "Utilizator inexistent.");

            Object catId = body.get("categoryId");
            if (catId == null) return error(400, "Alege o categorie.");
            Category cat = categoryRepository.findById(Long.valueOf(catId.toString()))
                    .filter(c -> c.getUser() != null && userId.equals(c.getUser().getId()))
                    .orElse(null);
            if (cat == null) return error(400, "Categorie invalidă.");

            BigDecimal limit = toAmount(body.get("limitAmount"));
            if (limit.signum() <= 0) return error(400, "Limita trebuie să fie mai mare ca 0.");

            boolean recurring = body.get("recurring") == null || Boolean.parseBoolean(body.get("recurring").toString());
            Integer month = null;
            Integer year = null;
            if (!recurring) {
                YearMonth now = YearMonth.now();
                month = body.get("month") != null ? Integer.valueOf(body.get("month").toString()) : now.getMonthValue();
                year = body.get("year") != null ? Integer.valueOf(body.get("year").toString()) : now.getYear();
                if (month < 1 || month > 12) return error(400, "Luna nu este validă.");
            }

            final Integer fMonth = month;
            final Integer fYear = year;
            Budget target = budgetRepository.findByUserId(userId).stream()
                    .filter(b -> b.getCategory() != null && cat.getId().equals(b.getCategory().getId()))
                    .filter(b -> recurring
                            ? PlanningService.isRecurring(b)
                            : (fMonth.equals(b.getMonth()) && fYear.equals(b.getYear())))
                    .findFirst()
                    .orElseGet(() -> {
                        Budget nb = new Budget();
                        nb.setUser(user);
                        nb.setCategory(cat);
                        return nb;
                    });

            target.setLimitAmount(limit);
            target.setMonth(month);
            target.setYear(year);
            Budget saved = budgetRepository.save(target);
            return ResponseEntity.ok(Map.of("id", saved.getId()));
        } catch (NumberFormatException e) {
            return error(400, "Valoare numerică invalidă.");
        }
    }

    @DeleteMapping("/budgets/{userId}/{id}")
    public ResponseEntity<?> deleteBudget(@PathVariable Long userId, @PathVariable Long id) {
        return budgetRepository.findById(id)
                .filter(b -> b.getUser() != null && userId.equals(b.getUser().getId()))
                .<ResponseEntity<?>>map(b -> {
                    budgetRepository.delete(b);
                    return ResponseEntity.ok(Map.of("deleted", id));
                })
                .orElse(error(404, "Bugetul nu a fost găsit."));
    }

    // ===================== SAVINGS GOALS =====================

    @GetMapping("/savings-goals/{userId}")
    public java.util.List<Map<String, Object>> getGoals(@PathVariable Long userId) {
        return planningService.goalsView(userId);
    }

    @PostMapping("/savings-goals/{userId}")
    public ResponseEntity<?> createGoal(@PathVariable Long userId, @RequestBody Map<String, Object> body) {
        try {
            User user = userRepository.findById(userId).orElse(null);
            if (user == null) return error(404, "Utilizator inexistent.");

            String title = body.get("title") == null ? "" : body.get("title").toString().trim();
            if (title.isEmpty()) return error(400, "Dă un nume obiectivului.");
            BigDecimal target = toAmount(body.get("targetAmount"));
            if (target.signum() <= 0) return error(400, "Ținta trebuie să fie mai mare ca 0.");
            BigDecimal current = body.get("currentAmount") == null ? BigDecimal.ZERO : toAmount(body.get("currentAmount"));
            if (current.signum() < 0) return error(400, "Suma strânsă nu poate fi negativă.");

            SavingsGoal g = new SavingsGoal();
            g.setUser(user);
            g.setTitle(title);
            g.setTargetAmount(target);
            g.setCurrentAmount(current);
            Object dl = body.get("deadline");
            g.setDeadline(dl == null || dl.toString().isBlank() ? null : LocalDate.parse(dl.toString().trim()));
            return ResponseEntity.ok(planningService.goalView(savingsGoalRepository.save(g)));
        } catch (NumberFormatException e) {
            return error(400, "Valoare numerică invalidă.");
        } catch (DateTimeParseException e) {
            return error(400, "Termenul nu este o dată validă.");
        }
    }

    @PutMapping("/savings-goals/{userId}/{id}")
    public ResponseEntity<?> updateGoal(@PathVariable Long userId, @PathVariable Long id,
                                        @RequestBody Map<String, Object> body) {
        SavingsGoal g = savingsGoalRepository.findById(id)
                .filter(x -> x.getUser() != null && userId.equals(x.getUser().getId()))
                .orElse(null);
        if (g == null) return error(404, "Obiectivul nu a fost găsit.");
        try {
            if (body.containsKey("title")) {
                String title = String.valueOf(body.get("title")).trim();
                if (title.isEmpty()) return error(400, "Numele nu poate fi gol.");
                g.setTitle(title);
            }
            if (body.containsKey("targetAmount")) {
                BigDecimal target = toAmount(body.get("targetAmount"));
                if (target.signum() <= 0) return error(400, "Ținta trebuie să fie mai mare ca 0.");
                g.setTargetAmount(target);
            }
            if (body.containsKey("deadline")) {
                Object dl = body.get("deadline");
                g.setDeadline(dl == null || dl.toString().isBlank() ? null : LocalDate.parse(dl.toString().trim()));
            }
            return ResponseEntity.ok(planningService.goalView(savingsGoalRepository.save(g)));
        } catch (NumberFormatException e) {
            return error(400, "Valoare numerică invalidă.");
        } catch (DateTimeParseException e) {
            return error(400, "Termenul nu este o dată validă.");
        }
    }

    /** Add money to a goal (positive amount) or take money out of it (negative amount). */
    @PostMapping("/savings-goals/{userId}/{id}/adjust")
    @Transactional
    public ResponseEntity<?> adjustGoal(@PathVariable Long userId, @PathVariable Long id,
                                        @RequestBody Map<String, Object> body) {
        SavingsGoal g = savingsGoalRepository.findById(id)
                .filter(x -> x.getUser() != null && userId.equals(x.getUser().getId()))
                .orElse(null);
        if (g == null) return error(404, "Obiectivul nu a fost găsit.");
        try {
            BigDecimal delta = toAmount(body.get("amount"));
            if (delta.signum() == 0) return error(400, "Suma trebuie să fie diferită de 0.");
            BigDecimal current = g.getCurrentAmount() == null ? BigDecimal.ZERO : g.getCurrentAmount();
            BigDecimal updated = current.add(delta);
            if (updated.signum() < 0) return error(400, "Nu poți retrage mai mult decât ai strâns.");
            g.setCurrentAmount(updated);
            return ResponseEntity.ok(planningService.goalView(savingsGoalRepository.save(g)));
        } catch (NumberFormatException e) {
            return error(400, "Suma nu este validă.");
        }
    }

    @DeleteMapping("/savings-goals/{userId}/{id}")
    public ResponseEntity<?> deleteGoal(@PathVariable Long userId, @PathVariable Long id) {
        return savingsGoalRepository.findById(id)
                .filter(x -> x.getUser() != null && userId.equals(x.getUser().getId()))
                .<ResponseEntity<?>>map(x -> {
                    savingsGoalRepository.delete(x);
                    return ResponseEntity.ok(Map.of("deleted", id));
                })
                .orElse(error(404, "Obiectivul nu a fost găsit."));
    }
}
