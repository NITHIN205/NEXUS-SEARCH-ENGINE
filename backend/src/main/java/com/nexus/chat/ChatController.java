package com.nexus.chat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.exception.NexusException;
import com.nexus.vault.Scope;
import com.nexus.web.WebSearchService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** AI chat: streaming answers (Server-Sent Events) and saved conversations. */
@RestController
@RequestMapping("/api/chat")
public class ChatController {

    private static final Logger log = LoggerFactory.getLogger(ChatController.class);

    private final ChatService chat;
    private final WebSearchService web;
    private final ObjectMapper mapper;
    private final ExecutorService workers = Executors.newFixedThreadPool(6, r -> {
        Thread t = new Thread(r, "nexus-chat");
        t.setDaemon(true);
        return t;
    });

    public ChatController(ChatService chat, WebSearchService web, ObjectMapper mapper) {
        this.chat = chat;
        this.web = web;
        this.mapper = mapper;
    }

    @PostMapping("/stream")
    public SseEmitter stream(@RequestBody ChatService.ChatRequest request,
                             @RequestHeader(value = "X-Nexus-Client", required = false) String clientId,
                             HttpServletRequest http, HttpServletResponse response) {
        Scope scope = Scope.current();
        String owner = ChatService.ownerKey(scope, clientId);
        chat.precheck(request, owner, ip(http));
        response.setHeader("X-Accel-Buffering", "no");
        response.setHeader("Cache-Control", "no-cache, no-transform");
        SseEmitter emitter = new SseEmitter(240_000L);
        AtomicBoolean closed = new AtomicBoolean(false);
        emitter.onCompletion(() -> closed.set(true));
        emitter.onTimeout(() -> closed.set(true));
        emitter.onError(e -> closed.set(true));
        ChatService.Sink sink = new ChatService.Sink() {
            private final StringBuilder pending = new StringBuilder();
            private long lastFlush = 0;

            private void send(String name, Object data) {
                if (closed.get()) return;
                try {
                    emitter.send(SseEmitter.event().name(name).data(mapper.writeValueAsString(data), MediaType.APPLICATION_JSON));
                } catch (IOException | IllegalStateException e) {
                    closed.set(true); // the reader went away (stop button, closed tab)
                }
            }

            private void flush() {
                if (pending.length() > 0) {
                    send("delta", Map.of("t", pending.toString()));
                    pending.setLength(0);
                }
                lastFlush = System.currentTimeMillis();
            }

            @Override
            public void meta(String conversationId, String title) {
                send("meta", Map.of("conversationId", conversationId, "title", title));
            }

            @Override
            public void status(String text) {
                send("status", Map.of("text", text));
            }

            @Override
            public void plan(ChatService.Plan plan) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("intent", plan.intent());
                m.put("useDocs", plan.useDocs());
                m.put("useWeb", plan.useWeb());
                m.put("webQueries", plan.webQueries());
                m.put("docQueries", plan.docQueries());
                m.put("subtasks", plan.subtasks());
                m.put("standalone", plan.standalone());
                send("plan", m);
            }

            @Override
            public void sources(List<ChatService.ChatSource> sources) {
                send("sources", Map.of("sources", sources));
            }

            @Override
            public void delta(String text) {
                pending.append(text);
                // Small batches keep the stream smooth without one network packet per token.
                if (pending.length() >= 24 || System.currentTimeMillis() - lastFlush > 60) flush();
            }

            @Override
            public void done(Map<String, Object> result) {
                flush();
                send("done", result);
            }

            @Override
            public boolean cancelled() {
                return closed.get();
            }
        };
        workers.submit(scope.wrap(() -> {
            try {
                chat.answer(request, owner, sink);
            } catch (NexusException e) {
                sink.status("");
                sendError(emitter, closed, e.getError(), e.getMessage());
            } catch (RuntimeException e) {
                log.warn("Chat answer failed", e);
                sendError(emitter, closed, "CHAT_FAILED", "Something went wrong while answering. Try again.");
            } finally {
                if (!closed.get()) {
                    try {
                        emitter.complete();
                    } catch (RuntimeException ignored) {
                        // already closed
                    }
                }
            }
        }));
        return emitter;
    }

    private void sendError(SseEmitter emitter, AtomicBoolean closed, String code, String message) {
        if (closed.get()) return;
        try {
            emitter.send(SseEmitter.event().name("error").data(mapper.writeValueAsString(Map.of("error", code, "message", message)), MediaType.APPLICATION_JSON));
        } catch (IOException | IllegalStateException ignored) {
            closed.set(true);
        }
    }

    @GetMapping("/conversations")
    public List<Map<String, Object>> conversations(@RequestHeader(value = "X-Nexus-Client", required = false) String clientId) {
        return chat.conversations(ChatService.ownerKey(Scope.current(), clientId));
    }

    @GetMapping("/conversations/{id}")
    public Map<String, Object> conversation(@PathVariable String id, @RequestHeader(value = "X-Nexus-Client", required = false) String clientId) {
        return chat.conversation(id, ChatService.ownerKey(Scope.current(), clientId));
    }

    @DeleteMapping("/conversations/{id}")
    public Map<String, Object> delete(@PathVariable String id, @RequestHeader(value = "X-Nexus-Client", required = false) String clientId) {
        chat.delete(id, ChatService.ownerKey(Scope.current(), clientId));
        return Map.of("deleted", true);
    }

    public record RenameRequest(String title) {
    }

    @PatchMapping("/conversations/{id}")
    public Map<String, Object> rename(@PathVariable String id, @RequestBody RenameRequest body,
                                      @RequestHeader(value = "X-Nexus-Client", required = false) String clientId) {
        chat.rename(id, ChatService.ownerKey(Scope.current(), clientId), body.title());
        return Map.of("renamed", true);
    }

    /** Health of the web search engines (used to check the deployment). */
    @GetMapping("/web-status")
    public Map<String, Object> webStatus(@RequestParam(defaultValue = "artificial intelligence") String q,
                                         @RequestParam(defaultValue = "false") boolean deep) {
        String query = q.length() > 120 ? q.substring(0, 120) : q;
        if (deep) return Map.of("query", query, "pages", web.diagnose(query));
        return Map.of("query", query, "engines", web.probe(query));
    }

    private static String ip(HttpServletRequest http) {
        String f = http.getHeader("X-Forwarded-For");
        return f != null && !f.isBlank() ? f.split(",")[0].strip() : http.getRemoteAddr();
    }
}
