package com.smartmoney.backend.service;

import com.smartmoney.backend.model.*;
import com.smartmoney.backend.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.*;

/** Budgets (spending limits per category) and savings goals, with their computed progress. */
@Service
@RequiredArgsConstructor
public class PlanningService {

    private final BudgetRepository budgetRepository;
    private final SavingsGoalRepository savingsGoalRepository;
    private final ReceiptItemRepository receiptItemRepository;
    private final ManualTransactionRepository manualTransactionRepository;

    private static BigDecimal nz(BigDecimal v) {
        return v == null ? BigDecimal.ZERO : v;
    }

    /** A budget with no month/year applies to every month. */
    public static boolean isRecurring(Budget b) {
        return b.getMonth() == null || b.getYear() == null;
    }

    /** What was spent in each category (by category name) during the given month. */
    public Map<String, BigDecimal> spentByCategory(Long userId, YearMonth ym) {
        LocalDateTime start = ym.atDay(1).atStartOfDay();
        LocalDateTime end = ym.plusMonths(1).atDay(1).atStartOfDay().minusNanos(1);

        Map<String, BigDecimal> totals = new HashMap<>();
        List<Object[]> rows = receiptItemRepository.sumByCategoryAndDateRange(userId, start.toString(), end.toString());
        if (rows != null) {
            for (Object[] row : rows) {
                if (row == null || row.length < 2 || row[0] == null) continue;
                BigDecimal v = row[1] instanceof BigDecimal
                        ? (BigDecimal) row[1]
                        : new BigDecimal(String.valueOf(row[1] != null ? row[1] : "0"));
                totals.merge(String.valueOf(row[0]), v, BigDecimal::add);
            }
        }
        for (ManualTransaction tx : manualTransactionRepository.findByUserIdOrderByDateDesc(userId)) {
            if (tx.getDate() == null || tx.getDate().isBefore(start) || tx.getDate().isAfter(end)) continue;
            String name = (tx.getCategory() != null && tx.getCategory().getName() != null)
                    ? tx.getCategory().getName()
                    : "Altele";
            totals.merge(name, nz(tx.getAmount()), BigDecimal::add);
        }
        return totals;
    }

    /**
     * Budget status for one month. For each category the month-specific budget (if any)
     * wins over the recurring (every month) one.
     */
    public Map<String, Object> budgetStatus(Long userId, YearMonth ym) {
        Map<String, BigDecimal> spent = spentByCategory(userId, ym);

        Map<Long, Budget> chosen = new LinkedHashMap<>();
        for (Budget b : budgetRepository.findByUserId(userId)) {
            if (b.getCategory() == null || b.getCategory().getId() == null) continue;
            boolean recurring = isRecurring(b);
            if (!recurring && !(b.getMonth() == ym.getMonthValue() && b.getYear() == ym.getYear())) continue;

            Long catId = b.getCategory().getId();
            Budget current = chosen.get(catId);
            if (current == null || (!recurring && isRecurring(current))) {
                chosen.put(catId, b);
            }
        }

        List<Map<String, Object>> rows = new ArrayList<>();
        BigDecimal totalLimit = BigDecimal.ZERO;
        BigDecimal totalSpent = BigDecimal.ZERO;

        for (Budget b : chosen.values()) {
            Category c = b.getCategory();
            BigDecimal limit = nz(b.getLimitAmount());
            BigDecimal sp = spent.getOrDefault(c.getName(), BigDecimal.ZERO);
            int percent = limit.signum() > 0
                    ? sp.multiply(BigDecimal.valueOf(100)).divide(limit, 0, RoundingMode.HALF_UP).intValue()
                    : 0;

            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", b.getId());
            row.put("categoryId", c.getId());
            row.put("category", c.getName());
            row.put("icon", c.getIcon());
            row.put("limit", limit);
            row.put("spent", sp);
            row.put("remaining", limit.subtract(sp));
            row.put("percent", percent);
            row.put("recurring", isRecurring(b));
            row.put("year", b.getYear());
            row.put("month", b.getMonth());
            rows.add(row);

            totalLimit = totalLimit.add(limit);
            totalSpent = totalSpent.add(sp);
        }
        rows.sort((x, y) -> Integer.compare((Integer) y.get("percent"), (Integer) x.get("percent")));

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("year", ym.getYear());
        result.put("month", ym.getMonthValue());
        result.put("budgets", rows);
        result.put("totalLimit", totalLimit);
        result.put("totalSpent", totalSpent);
        return result;
    }

    /** A savings goal with its progress, remaining amount and (if it has a deadline) the monthly pace needed. */
    public Map<String, Object> goalView(SavingsGoal g) {
        BigDecimal target = nz(g.getTargetAmount());
        BigDecimal current = nz(g.getCurrentAmount());
        BigDecimal remaining = target.subtract(current).max(BigDecimal.ZERO);
        int percent = target.signum() > 0
                ? Math.min(100, current.multiply(BigDecimal.valueOf(100)).divide(target, 0, RoundingMode.DOWN).intValue())
                : 0;
        boolean reached = target.signum() > 0 && current.compareTo(target) >= 0;

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", g.getId());
        m.put("title", g.getTitle());
        m.put("targetAmount", target);
        m.put("currentAmount", current);
        m.put("remaining", remaining);
        m.put("percent", percent);
        m.put("reached", reached);

        LocalDate deadline = g.getDeadline();
        m.put("deadline", deadline != null ? deadline.toString() : null);
        Long daysLeft = null;
        BigDecimal perMonth = null;
        boolean overdue = false;
        if (deadline != null) {
            daysLeft = ChronoUnit.DAYS.between(LocalDate.now(), deadline);
            if (daysLeft < 0 && !reached) overdue = true;
            if (!reached && daysLeft > 0 && remaining.signum() > 0) {
                long monthsLeft = Math.max(1, (long) Math.ceil(daysLeft / 30.0));
                perMonth = remaining.divide(BigDecimal.valueOf(monthsLeft), 2, RoundingMode.UP);
            }
        }
        m.put("daysLeft", daysLeft);
        m.put("perMonthNeeded", perMonth);
        m.put("overdue", overdue);
        return m;
    }

    public List<Map<String, Object>> goalsView(Long userId) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (SavingsGoal g : savingsGoalRepository.findByUserId(userId)) {
            out.add(goalView(g));
        }
        return out;
    }
}
