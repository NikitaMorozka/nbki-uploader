package com.nbkiuploader.domain.port;

import com.nbkiuploader.domain.model.DocumentArchive;
import com.nbkiuploader.domain.model.DocumentMatch;
import com.nbkiuploader.domain.model.DocumentSnapshot;
import com.nbkiuploader.domain.model.NbkiDocumentHistoryEntry;

import java.util.List;

/** Журнал отправок на диске (DATA_DIR/journal/{год}/{doc}/) — аналог journalService.js. */
public interface JournalRepository {

    /** Готовит чистую папку документа (удаляет старое, создаёт заново) перед сохранением zip. */
    void prepareDocumentDir(String documentBaseName);

    void saveZip(String documentBaseName, byte[] zipBytes);

    void saveTicketZip(String documentBaseName, int ticketNumber, byte[] zipBytes);

    List<DocumentMatch> findDocuments(String query);

    DocumentSnapshot getSnapshot(String documentBaseName, String year);

    /** Сырые байты сохранённого zip-тикета, или null если ещё не получен. */
    byte[] getTicketZipBytes(String documentBaseName, String year, int ticketNumber);

    DocumentArchive createDocumentArchive(String documentBaseName, String year);

    /** Документы за период [fromMs, toMs] со статусом, выведенным по факту наличия файлов в журнале. */
    List<NbkiDocumentHistoryEntry> listDocuments(long fromMs, long toMs);
}
