package com.nbkiuploader.domain.model.af;

import com.nbkiuploader.domain.model.TicketPollTarget;

import java.util.List;

/** План опроса тикета AF по всем площадкам — аналог buildAfTicketPollTargets(). */
public record AfTicketPollPlan(List<AfHostTicket> hosts, List<TicketPollTarget> targets) {
}
