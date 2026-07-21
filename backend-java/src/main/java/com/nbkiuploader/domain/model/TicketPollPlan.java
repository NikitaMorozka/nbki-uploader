package com.nbkiuploader.domain.model;

import java.util.List;

/** Полный план опроса тикета по всем площадкам — аналог результата buildTicketPollTargets(). */
public record TicketPollPlan(List<TicketPollTarget> targets) {
}
