import customtkinter as ctk
import google.generativeai as genai
import threading
import os
from tkinter import filedialog, messagebox

# Gemini API Key Setup
# Set your API key in environment variable: export GEMINI_API_KEY='your-key'
API_KEY = os.getenv("GEMINI_API_KEY", "")

class ChipScopeApp(ctk.CTk):
    def __init__(self):
        super().__init__()

        self.title("CHIPSCOPE AI PD ENGINEER")
        self.geometry("1100x700")
        ctk.set_appearance_mode("dark")
        
        # Theme colors
        self.cyber_blue = "#00f2ff"
        self.dark_bg = "#030711"
        
        # Configure Grid
        self.grid_columnconfigure(1, weight=1)
        self.grid_rowconfigure(0, weight=1)

        # Sidebar
        self.sidebar = ctk.CTkFrame(self, width=250, corner_radius=0, fg_color="#0a0f1d")
        self.sidebar.grid(row=0, column=0, sticky="nsew")
        
        self.logo_label = ctk.CTkLabel(self.sidebar, text="CHIPSCOPE", font=ctk.CTkFont(size=24, weight="bold"), text_color=self.cyber_blue)
        self.logo_label.pack(pady=20)
        
        self.new_chat_btn = ctk.CTkButton(self.sidebar, text="+ New Chat", fg_color="transparent", border_color=self.cyber_blue, border_width=1, hover_color="#0066cc", command=self.new_chat)
        self.new_chat_btn.pack(pady=10, padx=20, fill="x")
        
        self.upload_btn = ctk.CTkButton(self.sidebar, text="Upload Report", command=self.upload_file)
        self.upload_btn.pack(pady=10, padx=20, fill="x")
        
        # Chat Area
        self.chat_frame = ctk.CTkFrame(self, corner_radius=0, fg_color=self.dark_bg)
        self.chat_frame.grid(row=0, column=1, sticky="nsew")
        self.chat_frame.grid_rowconfigure(0, weight=1)
        self.chat_frame.grid_columnconfigure(0, weight=1)

        self.chat_display = ctk.CTkTextbox(self.chat_frame, state="disabled", font=("Courier", 12))
        self.chat_display.grid(row=0, column=0, padx=20, pady=(20, 0), sticky="nsew")

        # Input Area
        self.input_frame = ctk.CTkFrame(self.chat_frame, fg_color="transparent")
        self.input_frame.grid(row=1, column=0, padx=20, pady=20, sticky="ew")
        
        self.input_entry = ctk.CTkEntry(self.input_frame, placeholder_text="Instruct ChipScope Engineer...", font=("Inter", 14))
        self.input_entry.pack(side="left", fill="x", expand=True, padx=(0, 10))
        self.input_entry.bind("<Return>", lambda e: self.send_message())
        
        self.send_btn = ctk.CTkButton(self.input_frame, text="Send", width=100, fg_color=self.cyber_blue, text_color="black", command=self.send_message)
        self.send_btn.pack(side="right")

        # Backend AI
        if API_KEY:
            genai.configure(api_key=API_KEY)
            self.model = genai.GenerativeModel('gemini-2.0-flash')
            self.chat = self.model.start_chat()
        else:
            self.append_chat("SYSTEM", "WARNING: GEMINI_API_KEY environment variable missing. AI core offline.")

        self.file_context = ""

    def append_chat(self, role, message):
        self.chat_display.configure(state="normal")
        tag = "CHIPSCOPE" if role == "CHIPSCOPE" else "USER"
        color = self.cyber_blue if role == "CHIPSCOPE" else "white"
        
        self.chat_display.insert("end", f"\n[{tag}]: ", tag)
        self.chat_display.insert("end", f"{message}\n")
        self.chat_display.see("end")
        self.chat_display.configure(state="disabled")

    def upload_file(self):
        file_path = filedialog.askopenfilename()
        if file_path:
            with open(file_path, 'r') as f:
                self.file_context = f.read()
            self.append_chat("SYSTEM", f"Report '{os.path.basename(file_path)}' ingested into context buffer.")

    def new_chat(self):
        self.chat_display.configure(state="normal")
        self.chat_display.delete("1.0", "end")
        self.chat_display.configure(state="disabled")
        self.file_context = ""
        if API_KEY:
             self.chat = self.model.start_chat()
        self.append_chat("CHIPSCOPE", "System rebooted. Buffer cleared. Ready for analysis.")

    def send_message(self):
        prompt = self.input_entry.get()
        if not prompt.strip(): return
        
        self.append_chat("USER", prompt)
        self.input_entry.delete(0, "end")
        
        # Start AI thread
        threading.Thread(target=self.ai_query, args=(prompt,), daemon=True).start()

    def ai_query(self, prompt):
        try:
            full_prompt = prompt
            if self.file_context:
                full_prompt = f"CONTEXT:\n{self.file_context}\n\nQUERY: {prompt}"
            
            response = self.chat.send_message(full_prompt)
            self.after(0, lambda: self.append_chat("CHIPSCOPE", response.text))
        except Exception as e:
            self.after(0, lambda: self.append_chat("SYSTEM", f"ERROR: Communication link failed: {str(e)}"))

if __name__ == "__main__":
    app = ChipScopeApp()
    app.mainloop()
