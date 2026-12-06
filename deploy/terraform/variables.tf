variable "subscription_id" {
  description = "Ідентифікатор підписки Azure"
  type        = string
}

variable "prefix" {
  description = "Префікс назв ресурсів"
  type        = string
  default     = "codetrainer"
}

variable "location" {
  description = "Регіон Azure"
  type        = string
  default     = "polandcentral"
}

variable "dns_label" {
  description = "DNS-мітка сайту в домені <регіон>.cloudapp.azure.com"
  type        = string
}

variable "vm_size" {
  description = "Розмір віртуальної машини"
  type        = string
  default     = "Standard_B2s"
}

variable "admin_username" {
  description = "Ім'я користувача на віртуальній машині"
  type        = string
  default     = "azureuser"
}

variable "ssh_public_key_path" {
  description = "Шлях до відкритого SSH-ключа"
  type        = string
  default     = "~/.ssh/id_rsa.pub"
}

variable "repo_url" {
  description = "Адреса Git-репозиторію CodeTrainer"
  type        = string
}

variable "repo_branch" {
  description = "Гілка репозиторію"
  type        = string
  default     = "main"
}
