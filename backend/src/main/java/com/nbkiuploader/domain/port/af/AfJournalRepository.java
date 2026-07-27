package com.nbkiuploader.domain.port.af;

import com.nbkiuploader.domain.model.DocumentArchive;
import com.nbkiuploader.domain.model.DocumentMatch;
import com.nbkiuploader.domain.model.af.AfDocumentSnapshot;
import com.nbkiuploader.domain.model.af.AfDocumentStatus;
import com.nbkiuploader.domain.model.af.AfStatusPatch;

import java.util.List;

/** Журнал отправок AF на диске (DATA_DIR/journal/{год}/{doc}/) — аналог afJournalService.js. */
public interface AfJournalRepository {

    List<DocumentMatch> findDocuments(String query);

    AfDocumentSnapshot getSnapshot(String documentBaseName, String year);

    /** Документы, у которых sentAt попадает в [fromMs, toMs]. */
    List<AfDocumentSnapshot> listDocuments(long fromMs, long toMs);

    AfDocumentStatus writeStatus(String documentBaseName, String year, AfStatusPatch patch);

    /** Сохраняет уже подписанный файл в папку документа (вызывается только после успешной отправки). */
    void saveUploadFile(String documentBaseName, String filename, byte[] data);

    /**
     * Сохраняет исходный (неподписанный) XML в папку документа — как у НБКИ, где {doc}.zip
     * хранит и исходник, и подписанную версию. Раньше для AF исходник нигде не оставался, только
     * в рабочей под-папке share, которая удалялась сразу после отправки.
     */
    void saveOriginalXml(String documentBaseName, String filename, byte[] data);

    /** Сохраняет полученный тикет (XML) в папку документа. */
    void saveTicketFile(String documentBaseName, int ticketNumber, String filename, byte[] data);

    DocumentArchive createDocumentArchive(String documentBaseName, String year);
}
