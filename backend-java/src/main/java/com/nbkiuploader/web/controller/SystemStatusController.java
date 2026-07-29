package com.nbkiuploader.web.controller;

import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;

/** Общее состояние сервера для блока в настройках: сколько документов обработано, место на диске, CPU/RAM. */
@RestController
public class SystemStatusController {

    private final Path nbkiJournalRoot;
    private final Path afJournalRoot;
    private final Path afWatchDir;
    private final Path dataDir;

    public SystemStatusController(AppProperties properties) {
        this.nbkiJournalRoot = Path.of(properties.dataDir()).resolve("journal");
        this.afJournalRoot = Path.of(properties.af().dataDir()).resolve("journal");
        this.afWatchDir = Path.of(properties.af().watchDir());
        this.dataDir = Path.of(properties.dataDir());
    }

    @GetMapping("/api/system/status")
    public Map<String, Object> status() {
        var os = (com.sun.management.OperatingSystemMXBean) ManagementFactory.getOperatingSystemMXBean();
        long ramTotal = os.getTotalMemorySize();
        long ramFree = os.getFreeMemorySize();
        java.io.File diskRoot = dataDir.toFile();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("nbkiDocumentsProcessed", countDocuments(nbkiJournalRoot));
        body.put("afDocumentsProcessed", countDocuments(afJournalRoot));
        body.put("pendingInShare", countPendingShareFiles(afWatchDir));
        body.put("diskFreeBytes", diskRoot.getUsableSpace());
        body.put("diskTotalBytes", diskRoot.getTotalSpace());
        body.put("cpuLoad", os.getCpuLoad());
        body.put("ramTotalBytes", ramTotal);
        body.put("ramUsedBytes", ramTotal - ramFree);
        return body;
    }

    /** Считает папки документов journal/{год}/{doc}/ — без чтения status.json, только имена директорий. */
    private int countDocuments(Path journalRoot) {
        if (!Files.exists(journalRoot)) return 0;
        int count = 0;
        try (var years = Files.list(journalRoot)) {
            for (Path yearDir : (Iterable<Path>) years::iterator) {
                if (!Files.isDirectory(yearDir)) continue;
                try (var docs = Files.list(yearDir)) {
                    for (Path docDir : (Iterable<Path>) docs::iterator) {
                        if (Files.isDirectory(docDir)) count++;
                    }
                } catch (IOException ignored) {
                    // недоступная папка года — пропускаем
                }
            }
        } catch (IOException ignored) {
            return count;
        }
        return count;
    }

    /** Тот же фильтр, что и AfWatchScheduler.nextShareFile() — верхнеуровневые *.xml, ещё не подхваченные в работу. */
    private int countPendingShareFiles(Path watchDir) {
        if (!Files.exists(watchDir)) return 0;
        int count = 0;
        try (var files = Files.list(watchDir)) {
            for (Path p : (Iterable<Path>) files::iterator) {
                if (Files.isRegularFile(p) && p.getFileName().toString().toLowerCase().endsWith(".xml")) {
                    count++;
                }
            }
        } catch (IOException ignored) {
            return count;
        }
        return count;
    }
}
